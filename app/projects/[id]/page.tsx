'use client'
import { useEffect, useState, useRef } from 'react'
import { supabase, Project, WasteEntry, OtherEntry, DisposalSite, WasteType, Vehicle, MeetingNote } from '@/lib/supabase'
import { useParams, useRouter } from 'next/navigation'
import Link from 'next/link'
import { jstToday, jstDateOffset } from '@/lib/date'
import Checklist from './Checklist'
import BuildingInfo from './BuildingInfo'
import ForemanAssign from './ForemanAssign'
import WasteQuantity from './WasteQuantity'
import type { WasteQtyEntry } from '@/lib/wasteQuantity'
import { loadGate, GateState } from '@/lib/morningGate'
import { allocateOvertime, fetchOvertime, OvertimeShare } from '@/lib/overtime'
import { logAction } from '@/lib/audit'
import { useDeviceUser, isWorker } from '@/lib/user'
import { fetchAll } from '@/lib/fetchAll'
import { yenOf } from '@/lib/money'
import { pickFuelPrice } from '@/lib/fuelPrice'
import { isMobilizationFee, costTypeOf } from '@/lib/otherEntry'

type SortDir = 'asc' | 'desc'
type DetailTab = 'today' | 'ledger' | 'docs'
type DeleteTarget = { table: 'waste_entries' | 'other_entries' | 'labor_entries'; id: number; label: string }
type Worker = { id: number; name: string; company_name: string | null }

const LABOR_UNIT_PRICE_TAX_EXCL = 15000
const LABOR_UNIT_PRICE = Math.round(LABOR_UNIT_PRICE_TAX_EXCL * 1.1)
const LABOR_UNIT_PRICE_HALF = Math.round(LABOR_UNIT_PRICE / 2)

type EditTarget =
  | { type: 'waste'; id: number; date: string; site_id: string; waste_type_id: string; quantity: string }
  | { type: 'labor'; id: number; date: string; worker_id: string; day_type: 'full' | 'half' }
  | { type: 'other'; id: number; entry_type: 'fuel' | 'lease' | 'expense'; date: string; unit_price: string; quantity: string; fuel_type: '' | '軽油' | 'レギュラー'; note: string; vehicle_category: '' | 'rental' | 'owned'; vehicle_id: string; liter_price: string }

function CostBar({ label, amount, max, color }: { label: string; amount: number; max: number; color: string }) {
  const pct = max > 0 ? Math.round((amount / max) * 100) : 0
  return (
    <div className="mb-2">
      <div className="flex justify-between text-xs text-gray-600 mb-1">
        <span>{label}</span>
        <span className="font-medium">{amount.toLocaleString()}円</span>
      </div>
      <div className="h-3 bg-gray-100 rounded-full overflow-hidden">
        <div className={`h-full rounded-full transition-all duration-500 ${color}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
}

export default function ProjectDetailPage() {
  const { id } = useParams()
  const router = useRouter()
  const deviceUser = useDeviceUser()
  const [project, setProject] = useState<Project | null>(null)
  const [wasteEntries, setWasteEntries] = useState<WasteEntry[]>([])
  const [otherEntries, setOtherEntries] = useState<OtherEntry[]>([])
  const [laborEntries, setLaborEntries] = useState<any[]>([])
  const [scrapRecords, setScrapRecords] = useState<{ date: string; items: string | null; note: string | null; amount: number }[]>([])
  const [loading, setLoading] = useState(true)
  const [sortDir, setSortDir] = useState<SortDir>('desc')
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [sites, setSites] = useState<DisposalSite[]>([])
  const [wasteTypes, setWasteTypes] = useState<WasteType[]>([])
  const [workers, setWorkers] = useState<Worker[]>([])
  const [vehicles, setVehicles] = useState<Vehicle[]>([])
  const [editTarget, setEditTarget] = useState<EditTarget | null>(null)
  const [editSaving, setEditSaving] = useState(false)
  const [showChart, setShowChart] = useState(true)
  const [editNotes, setEditNotes] = useState(false)
  const [notesValue, setNotesValue] = useState('')
  const [uploadingAerial, setUploadingAerial] = useState(false)
  const [showAerial, setShowAerial] = useState(false)
  const aerialInputRef = useRef<HTMLInputElement>(null)
  const [latestNote, setLatestNote] = useState<MeetingNote | null>(null)
  const [checkedToday, setCheckedToday] = useState(true)
  const [checkItems, setCheckItems] = useState({ danger: false, cautions: false, notices: false })
  const [picking, setPicking] = useState(false)
  const [confirming, setConfirming] = useState(false)
  // 現場詳細のタブ。開き直しても同じタブに戻るよう、この画面の中だけで覚える
  const [detailTab, setDetailTab] = useState<DetailTab>(() => {
    try { const t = sessionStorage.getItem('ryoshin_detail_tab'); return t === 'ledger' || t === 'docs' ? t : 'today' } catch { return 'today' }
  })
  function selectTab(t: DetailTab) {
    setDetailTab(t)
    try { sessionStorage.setItem('ryoshin_detail_tab', t) } catch { /* 覚えられない端末では今回だけ */ }
  }
  const [todayGate, setTodayGate] = useState<GateState | null>(null)
  // この現場に振り分けた残業代（出面の残業代を、その日に入っていた現場へ人工の割合で分けた分）
  const [overtimeShares, setOvertimeShares] = useState<OvertimeShare[]>([])

  useEffect(() => { load() }, [id])

  async function load() {
    const todayStr = jstToday()
    const [{ data: p }, { data: we }, { data: oe }, { data: le }, { data: sr }, { data: s }, { data: wt }, { data: wk }, { data: vh }, { data: mn }, { data: mc }] = await Promise.all([
      supabase.from('projects').select('*').eq('id', id).single(),
      // 記録は1000行を超えても欠けないよう、続きまで取る（id も並びに入れて、ページの境目で取りこぼしや二重を出さない）
      fetchAll<WasteEntry>((f, t) => supabase.from('waste_entries').select('*, waste_types(name, unit, unit_price, entry_type, disposal_site_id, disposal_sites(name))').eq('project_id', id).order('date', { ascending: false }).order('id').range(f, t)),
      fetchAll<OtherEntry>((f, t) => supabase.from('other_entries').select('*, vehicles(name, category)').eq('project_id', id).order('date', { ascending: false }).order('id').range(f, t)),
      fetchAll<{ id: number; worker_id: number; date: string; day_type: string | null; amount: number }>((f, t) => supabase.from('labor_entries').select('*, workers(name, company_name)').eq('project_id', id).order('date', { ascending: false }).order('id').range(f, t)),
      supabase.from('scrap_records').select('date, items, note, amount').eq('project_id', id),
      supabase.from('disposal_sites').select('*').order('name'),
      supabase.from('waste_types').select('*').order('name'),
      supabase.from('workers').select('*').order('name'),
      supabase.from('vehicles').select('*').order('name'),
      supabase.from('meeting_notes').select('*').eq('project_id', id).order('date', { ascending: false }).limit(1).maybeSingle(),
      supabase.from('morning_checks').select('id').eq('project_id', id).eq('check_date', todayStr).maybeSingle(),
    ])
    setProject(p)
    setNotesValue(p?.notes ?? '')
    setWasteEntries(we)
    setOtherEntries(oe)
    setLaborEntries(le)
    setScrapRecords(sr ?? [])
    setSites(s ?? [])
    setWasteTypes((wt as any) ?? [])
    setWorkers(wk ?? [])
    setVehicles(vh ?? [])
    setLatestNote(mn ?? null)
    loadGate(supabase, Number(id), todayStr).then(setTodayGate).catch(() => setTodayGate(null))
    loadOvertimeShares(le)
    setCheckedToday(!!mc)
    setCheckItems({ danger: false, cautions: false, notices: false })
    setLoading(false)
  }

  // 残業代はほかの現場と分け合うことがあるので、同じ日・同じ人の人工の記録をほかの現場の分も読んで振り分ける
  async function loadOvertimeShares(mine: { worker_id: number; date: string }[]) {
    if (!mine.length) { setOvertimeShares([]); return }
    const dates = mine.map(e => e.date).sort()
    const from = dates[0], to = dates[dates.length - 1]
    const workerIds = [...new Set(mine.map(e => e.worker_id))]
    const overtime = (await fetchOvertime(supabase, from, to)).filter(o => o.worker_id != null && workerIds.includes(o.worker_id))
    if (!overtime.length) { setOvertimeShares([]); return }
    const { data: labor } = await fetchAll<{ project_id: number; worker_id: number; date: string; day_type: string | null }>(
      (f, t) => supabase.from('labor_entries').select('project_id, worker_id, date, day_type')
        .in('worker_id', workerIds).gte('date', from).lte('date', to).order('id').range(f, t))
    setOvertimeShares(allocateOvertime(overtime, labor).filter(o => o.project_id === Number(id)))
  }

  function tapMorningCheck() {
    if (confirming) return
    if (isWorker(deviceUser)) confirmMorningCheck(deviceUser.id, deviceUser.name)
    else setPicking(true)
  }

  async function confirmMorningCheck(workerId: number | null, name: string) {
    setConfirming(true)
    const todayStr = jstToday()
    const { error } = await supabase.from('morning_checks').insert({
      project_id: Number(id), check_date: todayStr, checked_by_id: workerId, checked_by_name: name,
    })
    setConfirming(false)
    // 23505＝同じ現場・同じ日をほかの人が先に確認済み（現場×日付で1回）。そのときは確認済みとして進める
    if (error && error.code !== '23505') { alert('保存できませんでした。もう一度お試しください。'); return }
    if (!error) logAction(supabase, 'create', 'morning_checks', null, `${project?.name ?? ''} の朝一チェックを確認した`)
    setPicking(false)
    setCheckedToday(true)
  }

  async function confirmDelete() {
    if (!deleteTarget) return
    setDeleting(true)
    const { error } = await supabase.from(deleteTarget.table).delete().eq('id', deleteTarget.id)
    setDeleting(false)
    // 消せなかったときは「消した」と記録に残さない
    if (error) { alert('削除できませんでした。もう一度お試しください。'); return }
    logAction(supabase, 'delete', deleteTarget.table, deleteTarget.id, `${project?.name ?? ''} の記録を消した：${deleteTarget.label}`)
    setDeleteTarget(null)
    load()
  }

  function openEditWaste(e: any) {
    setEditTarget({
      type: 'waste', id: e.id, date: e.date,
      site_id: String(e.waste_types?.disposal_site_id ?? ''),
      waste_type_id: String(e.waste_type_id),
      quantity: String(e.quantity),
    })
  }

  function openEditLabor(e: any) {
    setEditTarget({ type: 'labor', id: e.id, date: e.date, worker_id: String(e.worker_id), day_type: e.day_type })
  }

  async function openEditOther(e: OtherEntry) {
    const fuelType = (e.fuel_type === '軽油' || e.fuel_type === 'レギュラー') ? e.fuel_type : ''
    setEditTarget({
      type: 'other', id: e.id, entry_type: e.entry_type as 'fuel' | 'lease' | 'expense', date: e.date,
      unit_price: String(e.amount),
      quantity: e.entry_type === 'fuel' && Number(e.quantity) ? String(e.quantity) : '',
      fuel_type: fuelType,
      note: e.note ?? '',
      vehicle_category: e.vehicles?.category ?? '',
      vehicle_id: e.vehicle_id ? String(e.vehicle_id) : '',
      liter_price: '',
    })
    // 燃料代は、給油した日の月の単価を単価欄に入れておく。リットル数を直したら金額も計算し直されるように
    // （単価が空のままだと、リットル数を直しても古い金額のまま保存されていた）。開いただけでは金額は変えない
    if (e.entry_type !== 'fuel' || !fuelType) return
    const [{ data: fm }, { data: fp }] = await Promise.all([
      supabase.from('fuel_monthly_prices').select('month, fuel_type, unit_price'),
      supabase.from('fuel_prices').select('fuel_type, unit_price'),
    ])
    const hit = pickFuelPrice(e.date, fuelType, fm ?? [], fp ?? [])
    if (!hit) return
    setEditTarget(t => t && t.type === 'other' && t.id === e.id && t.liter_price === '' ? { ...t, liter_price: String(hit.price) } : t)
  }

  async function saveEdit() {
    if (!editTarget || editSaving) return
    setEditSaving(true)
    let error: unknown = null
    if (editTarget.type === 'waste') {
      const wt = wasteTypes.find(w => String(w.id) === editTarget.waste_type_id)
      // 日付だけ直したときは、入れたときの金額のままにする（マスタの単価がその後変わっていても、過去の金額を書き換えない）。
      // 種類か数量を変えたときだけ、今の単価で計算し直す
      const orig = wasteEntries.find(w => w.id === editTarget.id)
      const unchanged = !!orig && String(orig.waste_type_id) === editTarget.waste_type_id && Number(orig.quantity) === Number(editTarget.quantity)
      const amount = unchanged ? Number(orig.amount) : wt ? yenOf(wt.unit_price, editTarget.quantity) : 0
      const res = await supabase.from('waste_entries').update({
        waste_type_id: Number(editTarget.waste_type_id),
        date: editTarget.date,
        quantity: Number(editTarget.quantity),
        amount,
      }).eq('id', editTarget.id)
      error = res.error
    } else if (editTarget.type === 'labor') {
      // 人工も、作業員か全日／半日を変えたときだけ計算し直す（日付だけなら入れたときの金額のまま）
      const orig = laborEntries.find(l => l.id === editTarget.id)
      const unchanged = !!orig && String(orig.worker_id) === editTarget.worker_id && orig.day_type === editTarget.day_type
      const amount = unchanged ? Number(orig.amount) : editTarget.day_type === 'half' ? LABOR_UNIT_PRICE_HALF : LABOR_UNIT_PRICE
      const res = await supabase.from('labor_entries').update({
        worker_id: Number(editTarget.worker_id),
        date: editTarget.date,
        day_type: editTarget.day_type,
        amount,
      }).eq('id', editTarget.id)
      error = res.error
    } else {
      const amount = Number(editTarget.unit_price)
      const res = await supabase.from('other_entries').update({
        date: editTarget.date,
        quantity: editTarget.entry_type === 'fuel' && editTarget.quantity ? Number(editTarget.quantity) : 1,
        unit_price: amount,
        amount,
        note: editTarget.note || null,
        fuel_type: editTarget.entry_type === 'fuel' ? (editTarget.fuel_type || null) : null,
        // 経費の回送費は、どの重機の分かを残す（画面では選べないので、元の車両をそのまま保つ）
        ...(editTarget.entry_type === 'expense' ? {} : { vehicle_id: editTarget.entry_type === 'lease' && editTarget.vehicle_id ? Number(editTarget.vehicle_id) : null }),
      }).eq('id', editTarget.id)
      error = res.error
    }
    setEditSaving(false)
    // 保存できなかったときは編集画面を開いたまま（直した内容を残す）。「直した」とも記録しない
    if (error) { alert('保存できませんでした。もう一度お試しください。'); return }
    const editLabel = editTarget.type === 'waste' ? '廃材' : editTarget.type === 'labor' ? '人工' : 'その他費用'
    const editTable = editTarget.type === 'waste' ? 'waste_entries' : editTarget.type === 'labor' ? 'labor_entries' : 'other_entries'
    logAction(supabase, 'edit', editTable, editTarget.id, `${project?.name ?? ''} の${editLabel}（${editTarget.date}）を直した`)
    setEditTarget(null)
    load()
  }

  async function saveNotes() {
    const { error } = await supabase.from('projects').update({ notes: notesValue || null }).eq('id', id)
    if (error) { alert('保存できませんでした。もう一度お試しください。'); return }
    setEditNotes(false)
    load()
  }

  async function handleAerialUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    setUploadingAerial(true)
    const ext = file.name.split('.').pop()
    const path = `aerial/${id}/aerial.${ext}`
    const { error: upError } = await supabase.storage.from('project-files').upload(path, file, { upsert: true })
    // 写真を置けなかったときは、図面の場所（URL）を書き換えない（前の図面が見えなくなるため）
    let failed = !!upError
    if (!upError) {
      const { data: urlData } = supabase.storage.from('project-files').getPublicUrl(path)
      const { error } = await supabase.from('projects').update({ aerial_photo_url: urlData.publicUrl }).eq('id', id)
      failed = !!error
    }
    setUploadingAerial(false)
    if (aerialInputRef.current) aerialInputRef.current.value = ''
    if (failed) { alert('保存できませんでした。もう一度お試しください。'); return }
    load()
  }

  async function toggleStatus() {
    if (!project) return
    const newStatus = project.status === 'active' ? 'completed' : 'active'
    const end_date = newStatus === 'completed' ? jstToday() : null
    const { error } = await supabase.from('projects').update({ status: newStatus, end_date }).eq('id', id)
    if (error) { alert('保存できませんでした。もう一度お試しください。'); return }
    logAction(supabase, newStatus === 'completed' ? 'complete' : 'reopen', 'projects', Number(id),
      `${project.name} を${newStatus === 'completed' ? '完了にした' : '進行中に戻した'}`)
    load()
  }

  function downloadCSV() {
    const rows: string[][] = [['日付', '種別', '処分場', '廃材名・内容', '数量', '単位', '金額（円）']]

    sortedWaste.forEach((e: any) => {
      rows.push([
        e.date,
        e.waste_types?.entry_type === 'revenue' ? 'スクラップ収益' : '廃材処分費',
        e.waste_types?.disposal_sites?.name ?? '',
        e.waste_types?.name ?? '',
        String(e.quantity),
        e.waste_types?.unit ?? '',
        String(e.amount),
      ])
    })

    sortedLabor.forEach((e: any) => {
      const label = e.day_type === 'half' ? '人工費（半日）' : '人工費'
      rows.push([e.date, label, '', e.workers?.name ?? '', '1', '人', String(e.amount)])
    })

    overtimeShares.forEach(o => {
      rows.push([o.date, '人工費（残業代）', '', workers.find(w => w.id === o.worker_id)?.name ?? '', '1', '式', String(o.amount)])
    })

    sortedOther.forEach((e: any) => {
      const label = e.entry_type === 'fuel' ? `燃料代${e.fuel_type ? `（${e.fuel_type}）` : ''}`
        : isMobilizationFee(e) ? `回送費${e.vehicles ? `（${e.vehicles.name}）` : ''}`
        : e.entry_type === 'expense' ? '経費'
        : `車両代${e.vehicles ? `（${e.vehicles.category === 'owned' ? '自社' : 'リース'}・${e.vehicles.name}）` : ''}`
      const isFuelWithLiters = e.entry_type === 'fuel' && Number(e.quantity) > 0 && Number(e.quantity) !== 1
      rows.push([
        e.date, label, '', e.note ?? '',
        isFuelWithLiters ? String(e.quantity) : '1',
        isFuelWithLiters ? 'リットル' : '式',
        String(e.amount),
      ])
    })

    scrapRecords.forEach((r) => {
      let itemLabel = ''
      try { itemLabel = r.items ? JSON.parse(r.items).map((i: any) => i.name).join('・') : (r.items ?? '') }
      catch { itemLabel = r.items ?? '' }
      rows.push([r.date, 'スクラップ収益', '', itemLabel || r.note || '', '1', '式', String(r.amount)])
    })

    // メモや品目名に「"」が入っていても列がずれないよう、" は "" にする（CSVの決まり）
    const csv = rows.map(r => r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n')
    const bom = '﻿'
    const blob = new Blob([bom + csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${project?.name ?? '現場'}_台帳.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  const fmt = (n: number) => n.toLocaleString('ja-JP') + '円'

  if (loading) return <p className="text-center py-10 text-gray-500">読み込み中...</p>
  if (!project) return <p className="text-center py-10 text-gray-500">現場が見つかりません</p>

  const needsMorningCheck = !checkedToday && !!latestNote &&
    !!(latestNote.danger_points || latestNote.cautions || latestNote.notices)
  const allChecked =
    (!latestNote?.danger_points || checkItems.danger) &&
    (!latestNote?.cautions || checkItems.cautions) &&
    (!latestNote?.notices || checkItems.notices)

  if (needsMorningCheck) {
    return (
      <div>
        <button onClick={() => router.push('/projects')} className="text-blue-600 text-sm mb-3 py-1">← 現場一覧</button>
        <div className="bg-white rounded-2xl border border-amber-200 shadow-sm p-5">
          <div className="flex items-center gap-2 mb-1">
            <span className="text-2xl">⚠️</span>
            <h1 className="text-lg font-bold text-gray-800">朝一チェック（{project.name}）</h1>
          </div>
          <p className="text-sm text-gray-500 mb-4">
            この現場を開く前に、直近の議事録（{latestNote?.date}）の内容を確認してください。
          </p>
          <div className="flex flex-col gap-3 mb-4">
            {latestNote?.danger_points && (
              <label className="flex items-start gap-3 bg-red-50 border border-red-100 rounded-xl p-3 cursor-pointer">
                <input type="checkbox" className="mt-1 w-5 h-5 accent-red-600" checked={checkItems.danger}
                  onChange={e => setCheckItems(c => ({ ...c, danger: e.target.checked }))} />
                <div>
                  <p className="text-xs font-bold text-red-600 mb-1">⚠️ 危険箇所</p>
                  <p className="text-sm text-gray-800 whitespace-pre-wrap">{latestNote.danger_points}</p>
                </div>
              </label>
            )}
            {latestNote?.cautions && (
              <label className="flex items-start gap-3 bg-amber-50 border border-amber-100 rounded-xl p-3 cursor-pointer">
                <input type="checkbox" className="mt-1 w-5 h-5 accent-amber-600" checked={checkItems.cautions}
                  onChange={e => setCheckItems(c => ({ ...c, cautions: e.target.checked }))} />
                <div>
                  <p className="text-xs font-bold text-amber-700 mb-1">📌 注意事項（残しの箇所など）</p>
                  <p className="text-sm text-gray-800 whitespace-pre-wrap">{latestNote.cautions}</p>
                </div>
              </label>
            )}
            {latestNote?.notices && (
              <label className="flex items-start gap-3 bg-blue-50 border border-blue-100 rounded-xl p-3 cursor-pointer">
                <input type="checkbox" className="mt-1 w-5 h-5 accent-blue-600" checked={checkItems.notices}
                  onChange={e => setCheckItems(c => ({ ...c, notices: e.target.checked }))} />
                <div>
                  <p className="text-xs font-bold text-blue-700 mb-1">📣 伝達事項</p>
                  <p className="text-sm text-gray-800 whitespace-pre-wrap">{latestNote.notices}</p>
                </div>
              </label>
            )}
          </div>
          <div className="mb-4">
            <p className="text-sm font-medium mb-1">確認する人</p>
            <p className="text-xs text-gray-500">
              {isWorker(deviceUser) ? `${deviceUser.name}さんの名前で残ります` : 'ボタンを押すと確認した人を選びます'}
            </p>
          </div>
          <button onClick={tapMorningCheck} disabled={!allChecked || confirming}
            className="w-full bg-blue-600 text-white py-3 rounded-xl font-semibold disabled:opacity-40 transition">
            {confirming ? '確認中...' : '全て確認して現場へ進む'}
          </button>
          <p className="text-xs text-gray-400 mt-2 text-center">
            一度確認すると、今日はこの現場を使う全員がそのまま入れます
          </p>
        </div>

        <Link href={`/projects/${id}/today?date=${jstDateOffset(-1)}`}
          className="mt-3 flex items-center justify-between bg-white rounded-2xl border border-gray-200 px-4 py-3">
          <span>
            <span className="block text-sm font-bold text-gray-800">前の日の入れ忘れだけ入れる</span>
            <span className="block text-xs text-gray-500">朝一チェックは省いて、人工・処分代・経費のうち要るものだけ</span>
          </span>
          <span className="text-blue-700 font-bold">→</span>
        </Link>

        {picking && (
          <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40" onClick={() => setPicking(false)}>
            <div className="bg-white rounded-t-2xl shadow-xl p-4 w-full max-w-md max-h-[70vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
              <h3 className="font-bold mb-3">確認したのは誰ですか？</h3>
              <div className="flex flex-col gap-1.5">
                {workers.map(w => (
                  <button key={w.id} onClick={() => confirmMorningCheck(w.id, w.name)} disabled={confirming}
                    className="w-full text-left border border-gray-200 rounded-xl px-3 py-3 text-base disabled:opacity-40">
                    {w.name}
                  </button>
                ))}
              </div>
              <button onClick={() => setPicking(false)} className="w-full mt-3 py-2 text-sm text-gray-500">やめる</button>
            </div>
          </div>
        )}
      </div>
    )
  }

  const wasteCost = wasteEntries.filter((e: any) => e.waste_types?.entry_type === 'cost').reduce((s, e) => s + Number(e.amount), 0)
  const scrapRevenue = wasteEntries.filter((e: any) => e.waste_types?.entry_type === 'revenue').reduce((s, e) => s + Number(e.amount), 0)
    + scrapRecords.reduce((s, r) => s + Number(r.amount), 0)
  const overtimeAmt = overtimeShares.reduce((s, o) => s + o.amount, 0)
  const laborAmt = laborEntries.reduce((s, e) => s + Number(e.amount), 0) + otherEntries.filter(e => e.entry_type === 'labor').reduce((s, e) => s + Number(e.amount), 0) + overtimeAmt
  const fuelAmt = otherEntries.filter(e => e.entry_type === 'fuel').reduce((s, e) => s + Number(e.amount), 0)
  // 回送費は、どの入口から入れても経費に数える（以前に車両代で入れた分も。lib/otherEntry.ts）
  const leaseAmt = otherEntries.filter(e => costTypeOf(e) === 'lease').reduce((s, e) => s + Number(e.amount), 0)
  const leaseRentalAmt = otherEntries.filter(e => costTypeOf(e) === 'lease' && e.vehicles?.category === 'rental').reduce((s, e) => s + Number(e.amount), 0)
  const leaseOwnedAmt = otherEntries.filter(e => costTypeOf(e) === 'lease' && e.vehicles?.category === 'owned').reduce((s, e) => s + Number(e.amount), 0)
  const expenseAmt = otherEntries.filter(e => costTypeOf(e) === 'expense').reduce((s, e) => s + Number(e.amount), 0)
  const mobilizationAmt = otherEntries.filter(e => isMobilizationFee(e)).reduce((s, e) => s + Number(e.amount), 0)
  const totalCost = wasteCost + laborAmt + fuelAmt + leaseAmt + expenseAmt
  const profit = scrapRevenue - totalCost
  const isProfit = profit >= 0
  const budgetTotal = ['budget_waste_cost', 'budget_labor', 'budget_fuel', 'budget_lease', 'budget_expense']
    .reduce((sum, k) => sum + Number((project as unknown as Record<string, number | null>)[k] ?? 0), 0)
  const budgetPct = budgetTotal > 0 ? Math.round((totalCost / budgetTotal) * 100) : 0
  const todayStr = jstToday()
  const workDays = Math.max(1, Math.round((new Date(todayStr).getTime() - new Date(project.start_date).getTime()) / 86400000) + 1)
  const todayLabor = new Set(laborEntries.filter((e: { date: string }) => e.date === todayStr).map((e: { worker_id: number }) => e.worker_id)).size
  const todayWaste = wasteEntries.filter(e => e.date === todayStr).length
  const maxBar = Math.max(wasteCost, laborAmt, fuelAmt, leaseAmt, expenseAmt, scrapRevenue, 1)

  const sortFn = (a: any, b: any) =>
    sortDir === 'desc' ? b.date.localeCompare(a.date) : a.date.localeCompare(b.date)

  const sortedWaste = [...wasteEntries].sort(sortFn)
  // 処分場 → 種類ごとの数量の合計（社長の依頼。処分場の伝票と突き合わせるため）
  const wasteBySite = (() => {
    const map = new Map<string, { site: string; total: number; types: Map<string, { name: string; unit: string; qty: number; amount: number; count: number; revenue: boolean }> }>()
    for (const e of wasteEntries as unknown as { quantity: number; amount: number; waste_type_id: number; waste_types?: { name?: string; unit?: string; entry_type?: string; disposal_sites?: { name?: string } } }[]) {
      const site = e.waste_types?.disposal_sites?.name ?? '処分場不明'
      if (!map.has(site)) map.set(site, { site, total: 0, types: new Map() })
      const g = map.get(site)!
      const key = `${e.waste_type_id}`
      const t = g.types.get(key) ?? { name: e.waste_types?.name ?? '不明', unit: e.waste_types?.unit ?? '', qty: 0, amount: 0, count: 0, revenue: e.waste_types?.entry_type === 'revenue' }
      t.qty += Number(e.quantity); t.amount += Number(e.amount); t.count++
      g.types.set(key, t)
      if (!t.revenue) g.total += Number(e.amount)
    }
    return [...map.values()].sort((a, b) => b.total - a.total)
  })()
  const sortedLabor = [...laborEntries].sort(sortFn)
  const sortedOther = [...otherEntries].sort(sortFn)

  const otherLabel: Record<string, string> = { labor: '人工', fuel: '燃料代', lease: '車両代', expense: '経費' }

  return (
    <div>
      {/* 削除確認モーダル */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4">
          <div className="bg-white rounded-xl shadow-xl p-6 w-full max-w-sm">
            <h3 className="font-bold text-lg mb-2">削除の確認</h3>
            <p className="text-sm text-gray-600 mb-4">
              <span className="font-medium text-gray-900">{deleteTarget.label}</span> を削除しますか？<br />
              この操作は元に戻せません。
            </p>
            <div className="flex gap-3">
              <button onClick={() => setDeleteTarget(null)}
                className="flex-1 py-2 border rounded-lg text-gray-600 font-medium">
                キャンセル
              </button>
              <button onClick={confirmDelete} disabled={deleting}
                className="flex-1 py-2 bg-red-600 text-white rounded-lg font-medium disabled:opacity-50">
                {deleting ? '削除中...' : '削除する'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 編集モーダル */}
      {editTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4">
          <div className="bg-white rounded-xl shadow-xl p-6 w-full max-w-sm max-h-[85vh] overflow-y-auto">
            <h3 className="font-bold text-lg mb-4">記録を編集</h3>

            {editTarget.type === 'waste' && (
              <div className="flex flex-col gap-3">
                <div>
                  <label className="block text-sm font-medium mb-1">日付</label>
                  <input type="date" className="w-full border border-gray-200 rounded-xl px-3 py-2 text-base" value={editTarget.date}
                    onChange={e => setEditTarget({ ...editTarget, date: e.target.value })} />
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1">処分場</label>
                  <select className="w-full border border-gray-200 rounded-xl px-3 py-2 text-base" value={editTarget.site_id}
                    onChange={e => setEditTarget({ ...editTarget, site_id: e.target.value, waste_type_id: '' })}>
                    <option value="">選択してください</option>
                    {sites.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1">廃材種類</label>
                  <select className="w-full border border-gray-200 rounded-xl px-3 py-2 text-base" value={editTarget.waste_type_id}
                    onChange={e => setEditTarget({ ...editTarget, waste_type_id: e.target.value })}
                    disabled={!editTarget.site_id}>
                    <option value="">選択してください</option>
                    {wasteTypes.filter(w => String(w.disposal_site_id) === editTarget.site_id).map(w => (
                      <option key={w.id} value={w.id}>{w.name}（{w.unit_price.toLocaleString()}円/{w.unit}）</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1">数量</label>
                  <input type="number" step="0.001" inputMode="decimal" className="w-full border border-gray-200 rounded-xl px-3 py-2 text-base"
                    value={editTarget.quantity} onChange={e => setEditTarget({ ...editTarget, quantity: e.target.value })} />
                </div>
              </div>
            )}

            {editTarget.type === 'labor' && (
              <div className="flex flex-col gap-3">
                <div>
                  <label className="block text-sm font-medium mb-1">日付</label>
                  <input type="date" className="w-full border border-gray-200 rounded-xl px-3 py-2 text-base" value={editTarget.date}
                    onChange={e => setEditTarget({ ...editTarget, date: e.target.value })} />
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1">作業員</label>
                  <select className="w-full border border-gray-200 rounded-xl px-3 py-2 text-base" value={editTarget.worker_id}
                    onChange={e => setEditTarget({ ...editTarget, worker_id: e.target.value })}>
                    {workers.map(w => <option key={w.id} value={w.id}>{w.name}{w.company_name ? `（${w.company_name}）` : ''}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1">出勤区分</label>
                  <div className="flex gap-2">
                    <button type="button" onClick={() => setEditTarget({ ...editTarget, day_type: 'full' })}
                      className={`flex-1 py-2 rounded border text-sm font-medium ${editTarget.day_type === 'full' ? 'bg-blue-600 text-white border-blue-600' : 'border-gray-300 text-gray-600'}`}>
                      1日
                    </button>
                    <button type="button" onClick={() => setEditTarget({ ...editTarget, day_type: 'half' })}
                      className={`flex-1 py-2 rounded border text-sm font-medium ${editTarget.day_type === 'half' ? 'bg-blue-600 text-white border-blue-600' : 'border-gray-300 text-gray-600'}`}>
                      半日
                    </button>
                  </div>
                </div>
              </div>
            )}

            {editTarget.type === 'other' && (
              <div className="flex flex-col gap-3">
                <div>
                  <label className="block text-sm font-medium mb-1">日付</label>
                  <input type="date" className="w-full border border-gray-200 rounded-xl px-3 py-2 text-base" value={editTarget.date}
                    onChange={e => setEditTarget({ ...editTarget, date: e.target.value })} />
                </div>
                {editTarget.entry_type === 'lease' && (
                  <>
                    <div>
                      <label className="block text-sm font-medium mb-1">区分</label>
                      <div className="flex gap-2">
                        <button type="button" onClick={() => setEditTarget({ ...editTarget, vehicle_category: 'rental', vehicle_id: '' })}
                          className={`flex-1 py-2 rounded border text-sm font-medium ${editTarget.vehicle_category === 'rental' ? 'bg-blue-600 text-white border-blue-600' : 'border-gray-300 text-gray-600'}`}>
                          リース
                        </button>
                        <button type="button" onClick={() => setEditTarget({ ...editTarget, vehicle_category: 'owned', vehicle_id: '' })}
                          className={`flex-1 py-2 rounded border text-sm font-medium ${editTarget.vehicle_category === 'owned' ? 'bg-blue-600 text-white border-blue-600' : 'border-gray-300 text-gray-600'}`}>
                          自社
                        </button>
                      </div>
                    </div>
                    <div>
                      <label className="block text-sm font-medium mb-1">車両・重機</label>
                      <select className="w-full border border-gray-200 rounded-xl px-3 py-2 text-base" value={editTarget.vehicle_id}
                        disabled={!editTarget.vehicle_category}
                        onChange={e => {
                          const vid = e.target.value
                          const v = vehicles.find(v => String(v.id) === vid)
                          setEditTarget(t => t && t.type === 'other' ? { ...t, vehicle_id: vid, unit_price: v?.default_price ? String(v.default_price) : t.unit_price } : t)
                        }}>
                        <option value="">選択してください</option>
                        {vehicles.filter(v => v.category === editTarget.vehicle_category).map(v => (
                          <option key={v.id} value={v.id}>{v.name}{v.default_price ? `（${v.default_price.toLocaleString()}円/${v.unit}）` : ''}</option>
                        ))}
                      </select>
                    </div>
                  </>
                )}
                {editTarget.entry_type === 'fuel' && (
                  <>
                    <div>
                      <label className="block text-sm font-medium mb-1">種類</label>
                      <div className="flex gap-2">
                        <button type="button" onClick={() => setEditTarget({ ...editTarget, fuel_type: '軽油' })}
                          className={`flex-1 py-2 rounded border text-sm font-medium ${editTarget.fuel_type === '軽油' ? 'bg-blue-600 text-white border-blue-600' : 'border-gray-300 text-gray-600'}`}>
                          軽油
                        </button>
                        <button type="button" onClick={() => setEditTarget({ ...editTarget, fuel_type: 'レギュラー' })}
                          className={`flex-1 py-2 rounded border text-sm font-medium ${editTarget.fuel_type === 'レギュラー' ? 'bg-blue-600 text-white border-blue-600' : 'border-gray-300 text-gray-600'}`}>
                          レギュラー
                        </button>
                      </div>
                    </div>
                    <div>
                      <label className="block text-sm font-medium mb-1">数量（リットル）</label>
                      <input type="number" step="0.01" inputMode="decimal" className="w-full border border-gray-200 rounded-xl px-3 py-2 text-base"
                        value={editTarget.quantity} onChange={e => {
                          const quantity = e.target.value
                          setEditTarget(t => t && t.type === 'other' ? {
                            ...t, quantity,
                            unit_price: t.liter_price && quantity ? String(yenOf(t.liter_price, quantity)) : t.unit_price,
                          } : t)
                        }} />
                    </div>
                    <div>
                      <label className="block text-sm font-medium mb-1">単価（円/L・任意）</label>
                      <input type="number" step="0.01" inputMode="decimal" className="w-full border border-gray-200 rounded-xl px-3 py-2 text-base"
                        value={editTarget.liter_price} placeholder="例：165" onChange={e => {
                          const literPrice = e.target.value
                          setEditTarget(t => t && t.type === 'other' ? {
                            ...t, liter_price: literPrice,
                            unit_price: literPrice && t.quantity ? String(yenOf(literPrice, t.quantity)) : t.unit_price,
                          } : t)
                        }} />
                      <p className="text-xs text-gray-400 mt-1">単価を入れると金額欄に自動計算されます</p>
                      {!editTarget.liter_price && (
                        <p className="text-xs text-amber-700 mt-1">単価が入っていません。リットル数を直すときは、単価（円/L）も入れてください（金額が計算し直されます）。</p>
                      )}
                    </div>
                  </>
                )}
                <div>
                  <label className="block text-sm font-medium mb-1">金額（円）</label>
                  <input type="number" inputMode="numeric" className="w-full border border-gray-200 rounded-xl px-3 py-2 text-base"
                    value={editTarget.unit_price} onChange={e => setEditTarget({ ...editTarget, unit_price: e.target.value })} />
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1">メモ（任意）</label>
                  <input className="w-full border border-gray-200 rounded-xl px-3 py-2 text-base"
                    value={editTarget.note} onChange={e => setEditTarget({ ...editTarget, note: e.target.value })} />
                </div>
              </div>
            )}

            <div className="flex gap-3 mt-5">
              <button onClick={() => setEditTarget(null)}
                className="flex-1 py-2 border rounded-lg text-gray-600 font-medium">
                キャンセル
              </button>
              <button onClick={saveEdit} disabled={editSaving}
                className="flex-1 py-2 bg-blue-600 text-white rounded-lg font-medium disabled:opacity-50">
                {editSaving ? '保存中...' : '保存する'}
              </button>
            </div>
          </div>
        </div>
      )}

      <button onClick={() => router.push('/projects')} className="text-blue-600 text-sm mb-3 py-1">← 現場一覧</button>

      <div className="flex justify-between items-start mb-4">
        <div>
          <h1 className="text-xl font-bold">{project.name}</h1>
          <p className="text-sm text-gray-500">{project.start_date} 〜 {project.end_date ?? '進行中'}</p>
          {project.location && (
            <a
              href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(project.location)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-sm text-blue-600 hover:underline mt-1"
            >
              📍 {project.location}
            </a>
          )}
        </div>
        <Link href={`/projects/${id}/today`} className="bg-blue-900 hover:bg-blue-800 text-white px-4 py-2.5 rounded-full text-sm font-semibold shadow-sm transition shrink-0">
          ＋ 今日の記入
        </Link>
      </div>

      {/* 支出と予算の使い具合。見出しのすぐ下に1本の棒で */}
      <div className="bg-white rounded-2xl border border-gray-100 p-3 mb-3">
        <div className="flex justify-between items-baseline gap-2">
          <span className="text-xs font-bold text-gray-500">支出{budgetTotal > 0 ? `（予算 ${budgetTotal.toLocaleString()}円）` : ''}</span>
          <span className="font-mono font-bold text-lg">{fmt(totalCost)}</span>
        </div>
        {budgetTotal > 0 && (
          <>
            <div className="h-2 rounded-full bg-gray-100 overflow-hidden mt-2">
              <div className={`h-full rounded-full ${budgetPct > 100 ? 'bg-red-600' : budgetPct > 85 ? 'bg-amber-400' : 'bg-blue-900'}`} style={{ width: `${Math.min(budgetPct, 100)}%` }} />
            </div>
            <p className="text-[11px] text-gray-500 mt-1">予算の {budgetPct}% を使用{project.status === 'active' ? `　／　工期 ${workDays}日目` : ''}</p>
          </>
        )}
        {budgetTotal === 0 && <p className="text-[11px] text-gray-500 mt-1">予算は「資料 → 予算・工程」で入れられます。</p>}
      </div>

      {/* 長い1枚だったのを、今日・台帳・資料の3つに分けた（2026-09） */}
      <div className="grid grid-cols-3 gap-1 bg-gray-200/70 rounded-xl p-1 mb-3" role="tablist" aria-label="現場詳細の切り替え">
        {([['today', '今日'], ['ledger', '台帳'], ['docs', '資料']] as [DetailTab, string][]).map(([t, label]) => (
          <button key={t} role="tab" aria-selected={detailTab === t} onClick={() => selectTab(t)}
            className={`py-2 rounded-lg text-sm font-bold ${detailTab === t ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500'}`}>
            {label}
          </button>
        ))}
      </div>

      {detailTab === 'today' && (
        <>
          <div className="bg-white rounded-2xl border border-gray-100 p-3 mb-3">
            <p className="text-sm font-bold text-gray-700">今日（{todayStr.slice(5).replace('-', '/')}）</p>
            <div className="flex flex-wrap gap-1.5 mt-2">
              {[
                { label: 'KY写真', done: todayGate?.ky, href: `/projects/${id}/ky` },
                { label: '議事録', done: todayGate?.minutes, href: `/projects/${id}/minutes` },
                ...(todayGate?.toolsRequired ? [{ label: '道具', done: todayGate?.tools, href: `/projects/${id}/tools` }] : []),
                ...(todayGate?.greaseRequired ? [{ label: 'グリス', done: todayGate?.grease, href: `/projects/${id}/grease` }] : []),
              ].map(c => (
                <Link key={c.label} href={c.href}
                  className={`text-xs font-bold rounded-lg border px-2 py-1.5 ${c.done ? 'bg-emerald-50 border-transparent text-emerald-700' : 'bg-amber-50 border-amber-400 text-amber-900'}`}>
                  {c.label}{c.done ? ' ✓' : ' まだ'}
                </Link>
              ))}
              <span className={`text-xs font-bold rounded-lg border px-2 py-1.5 ${todayLabor > 0 ? 'bg-emerald-50 border-transparent text-emerald-700' : 'bg-white border-gray-200 text-gray-500'}`}>人工 {todayLabor > 0 ? `${todayLabor}名` : 'まだ'}</span>
              <span className={`text-xs font-bold rounded-lg border px-2 py-1.5 ${todayWaste > 0 ? 'bg-emerald-50 border-transparent text-emerald-700' : 'bg-white border-gray-200 text-gray-500'}`}>処分 {todayWaste > 0 ? `${todayWaste}件` : 'なし'}</span>
            </div>
            <Link href={`/projects/${id}/today`} className="mt-3 flex items-center justify-center min-h-12 rounded-xl bg-blue-900 text-white font-bold">
              今日の記入をする
            </Link>
          </div>

          <ForemanAssign projectId={Number(id)} projectName={project.name} />

      {/* 着工前の確認。揃っていない間は黄色で目立たせる */}
      <Checklist projectId={Number(id)} />


      {/* ステータス・操作ボタン */}
      <div className="flex gap-2 mb-4 flex-wrap">
        <span className={`text-xs px-3 py-1.5 rounded-full font-medium ${project.status === 'active' ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-500'}`}>
          {project.status === 'active' ? '進行中' : '完了'}
        </span>
        <button onClick={toggleStatus}
          className="text-xs px-3 py-1.5 rounded-full border text-gray-600 bg-white">
          {project.status === 'active' ? '完了にする' : '進行中に戻す'}
        </button>
        <button onClick={downloadCSV}
          className="text-xs px-3 py-1.5 rounded-full border text-blue-600 bg-white ml-auto">
          CSV出力
        </button>
      </div>

        </>
      )}

      {detailTab === 'ledger' && (
        <>
      {/* 集計カード */}
      <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4 mb-4">
        <div className="flex justify-between items-center mb-3">
          <h2 className="font-bold text-gray-700">集計</h2>
          <button onClick={() => setShowChart(v => !v)} className="text-xs text-blue-600">
            {showChart ? 'グラフを隠す' : 'グラフを表示'}
          </button>
        </div>
        <div className="grid grid-cols-2 gap-1 text-sm">
          <div className="text-gray-600">廃材処分費</div><div className="text-right font-medium text-red-600">{fmt(wasteCost)}</div>
          <div className="text-gray-600">スクラップ収益</div><div className="text-right font-medium text-blue-600">{fmt(scrapRevenue)}</div>
          <div className="text-gray-600">人工費</div><div className="text-right">{fmt(laborAmt)}</div>
          {overtimeAmt > 0 && (
            <div className="col-span-2 text-xs text-gray-400 flex justify-between -mt-0.5 mb-0.5">
              <span>うち残業代 {fmt(overtimeAmt)}（出面で入れた分）</span>
            </div>
          )}
          <div className="text-gray-600">燃料代</div><div className="text-right">{fmt(fuelAmt)}</div>
          <div className="text-gray-600">車両代</div><div className="text-right">{fmt(leaseAmt)}</div>
          {leaseAmt > 0 && (
            <div className="col-span-2 text-xs text-gray-400 flex justify-between -mt-0.5 mb-0.5">
              <span>内訳：リース {fmt(leaseRentalAmt)}／自社 {fmt(leaseOwnedAmt)}</span>
            </div>
          )}
          <div className="text-gray-600">経費</div><div className="text-right">{fmt(expenseAmt)}</div>
          {mobilizationAmt > 0 && (
            <div className="col-span-2 text-xs text-gray-400 flex justify-between -mt-0.5 mb-0.5">
              <span>うち回送費 {fmt(mobilizationAmt)}</span>
            </div>
          )}
          <div className="font-bold border-t pt-1 mt-1">支出合計</div>
          <div className="text-right font-bold border-t pt-1 mt-1 text-red-700">{fmt(totalCost)}</div>
        </div>

        {/* 損益 */}
        <div className={`mt-3 rounded-lg px-3 py-2 flex justify-between items-center ${isProfit ? 'bg-blue-50' : 'bg-red-50'}`}>
          <span className="font-bold text-gray-700">差引損益</span>
          <span className={`font-bold text-lg ${isProfit ? 'text-blue-700' : 'text-red-700'}`}>
            {isProfit ? '+' : ''}{fmt(profit)}
          </span>
        </div>

        {/* グラフ */}
        {showChart && (
          <div className="mt-4 border-t pt-3">
            <p className="text-xs text-gray-500 mb-3">費用内訳</p>
            <CostBar label="廃材処分費" amount={wasteCost} max={maxBar} color="bg-red-400" />
            <CostBar label="スクラップ収益" amount={scrapRevenue} max={maxBar} color="bg-blue-400" />
            <CostBar label="人工費" amount={laborAmt} max={maxBar} color="bg-orange-400" />
            <CostBar label="燃料代" amount={fuelAmt} max={maxBar} color="bg-yellow-400" />
            <CostBar label="車両代" amount={leaseAmt} max={maxBar} color="bg-purple-400" />
            <CostBar label="経費" amount={expenseAmt} max={maxBar} color="bg-gray-400" />
          </div>
        )}
      </div>

      {/* 廃材の種類ごとの数量（処分場が違っても同じ名前はまとめ、kg とトンはトンにそろえる） */}
      <div className="mb-4">
        <WasteQuantity entries={wasteEntries as unknown as WasteQtyEntry[]} title="廃材の種類ごとの数量" showSites />
      </div>

      {/* 処分場・種類ごとの数量の合計 */}
      <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4 mb-4">
        <h2 className="font-bold text-gray-700 mb-1">処分場・種類ごとの数量</h2>
        <p className="text-xs text-gray-500 mb-2">この現場から処分場へ持っていった量の合計です。</p>
        {wasteBySite.length === 0 && <p className="text-sm text-gray-400">廃材の記録はまだありません。</p>}
        <div className="flex flex-col gap-3">
          {wasteBySite.map(g => (
            <div key={g.site}>
              <div className="flex justify-between items-baseline border-b border-gray-200 pb-1">
                <span className="text-sm font-bold">{g.site}</span>
                <span className="text-sm font-bold text-red-700">{fmt(g.total)}</span>
              </div>
              {[...g.types.values()].sort((a, b) => b.amount - a.amount).map(t => (
                <div key={t.name + t.unit} className="flex justify-between items-baseline gap-2 py-1.5 text-sm border-b border-gray-50 last:border-0">
                  <span className="min-w-0">
                    {t.name}
                    <span className="font-bold ml-2">{(Math.round(t.qty * 1000) / 1000).toLocaleString()}{t.unit}</span>
                    {t.unit === 'kg' && t.qty >= 1000 && <span className="text-xs text-gray-500 ml-1">（約{(Math.round(t.qty / 100) / 10).toLocaleString()}t）</span>}
                    <span className="text-xs text-gray-400 ml-2">{t.count}回</span>
                  </span>
                  <span className={`shrink-0 ${t.revenue ? 'text-blue-700' : ''}`}>{t.revenue ? '買取 ' : ''}{fmt(t.amount)}</span>
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>

      {/* ソート切替 */}
      <div className="flex justify-between items-center mb-2">
        <h2 className="font-bold text-gray-700">記録一覧</h2>
        <button
          onClick={() => setSortDir(d => d === 'desc' ? 'asc' : 'desc')}
          className="text-xs text-gray-500 border border-gray-200 rounded-xl px-2 py-1 bg-white"
        >
          日付 {sortDir === 'desc' ? '▼ 新しい順' : '▲ 古い順'}
        </button>
      </div>

      {/* 廃材記録一覧 */}
      <h3 className="text-sm font-semibold text-gray-600 mb-2">廃材記録</h3>
      {sortedWaste.length === 0 && <p className="text-gray-400 text-sm mb-4">記録なし</p>}
      <div className="flex flex-col gap-2 mb-4">
        {sortedWaste.map((e: any) => (
          <div key={e.id} className="bg-white rounded-xl border border-gray-100 shadow-sm px-3 py-3 flex justify-between items-center text-sm">
            <div className="flex-1 min-w-0">
              <span className="font-medium">{e.date}</span>
              <span className="text-gray-500 mx-1">·</span>
              <span className="text-gray-500">{e.waste_types?.disposal_sites?.name}</span>
              <span className="mx-1">·</span>
              <span>{e.waste_types?.name}</span>
              <span className="text-gray-500 ml-1">{e.quantity}{e.waste_types?.unit}</span>
            </div>
            <div className="flex items-center gap-3 shrink-0 ml-2">
              <span className={`font-medium ${e.waste_types?.entry_type === 'revenue' ? 'text-blue-600' : 'text-red-600'}`}>
                {e.waste_types?.entry_type === 'revenue' ? '+' : ''}{fmt(Number(e.amount))}
              </span>
              <button onClick={() => openEditWaste(e)} className="text-gray-400 hover:text-blue-500 text-xs px-1 py-1">編集</button>
              <button
                onClick={() => setDeleteTarget({ table: 'waste_entries', id: e.id, label: `${e.date} ${e.waste_types?.name}` })}
                className="text-gray-300 hover:text-red-400 text-lg leading-none px-1 py-1"
              >✕</button>
            </div>
          </div>
        ))}
      </div>

      {/* 人工記録一覧 */}
      <h3 className="text-sm font-semibold text-gray-600 mb-2">人工記録</h3>
      {sortedLabor.length === 0 && <p className="text-gray-400 text-sm mb-4">記録なし</p>}
      <div className="flex flex-col gap-2 mb-4">
        {sortedLabor.map((e: any) => (
          <div key={e.id} className="bg-white rounded-xl border border-gray-100 shadow-sm px-3 py-3 flex justify-between items-center text-sm">
            <div className="flex-1">
              <span className="font-medium">{e.date}</span>
              <span className="mx-1">·</span>
              <span>{e.workers?.name}</span>
              {e.workers?.company_name && <span className="text-gray-500 ml-1">（{e.workers.company_name}）</span>}
              {e.day_type === 'half' && <span className="text-orange-500 ml-1 text-xs font-medium">（半日）</span>}
            </div>
            <div className="flex items-center gap-3 shrink-0 ml-2">
              <span className="font-medium">{Number(e.amount).toLocaleString()}円</span>
              <button onClick={() => openEditLabor(e)} className="text-gray-400 hover:text-blue-500 text-xs px-1 py-1">編集</button>
              <button
                onClick={() => setDeleteTarget({ table: 'labor_entries', id: e.id, label: `${e.date} ${e.workers?.name}` })}
                className="text-gray-300 hover:text-red-400 text-lg leading-none px-1 py-1"
              >✕</button>
            </div>
          </div>
        ))}
      </div>

      {/* その他記録一覧 */}
      <h3 className="text-sm font-semibold text-gray-600 mb-2">その他費用</h3>
      {sortedOther.length === 0 && <p className="text-gray-400 text-sm">記録なし</p>}
      <div className="flex flex-col gap-2 pb-8">
        {sortedOther.map((e) => (
          <div key={e.id} className="bg-white rounded-xl border border-gray-100 shadow-sm px-3 py-3 flex justify-between items-center text-sm">
            <div className="flex-1">
              <span className="font-medium">{e.date}</span>
              <span className="text-gray-500 mx-1">·</span>
              <span>{isMobilizationFee(e) ? '回送費' : otherLabel[e.entry_type]}</span>
              {e.fuel_type && <span className="text-gray-500 ml-1">（{e.fuel_type}{Number(e.quantity) > 0 && Number(e.quantity) !== 1 ? ` ${e.quantity}L` : ''}）</span>}
              {e.vehicles && (
                <span className={`text-xs ml-1 px-1 rounded ${e.vehicles.category === 'owned' ? 'bg-green-100 text-green-700' : 'bg-purple-100 text-purple-700'}`}>
                  {e.vehicles.category === 'owned' ? '自社' : 'リース'}・{e.vehicles.name}
                </span>
              )}
              {e.note && <span className="text-gray-500 ml-1">({e.note})</span>}
            </div>
            <div className="flex items-center gap-3 shrink-0 ml-2">
              <span className="font-medium">{fmt(Number(e.amount))}</span>
              <button onClick={() => openEditOther(e)} className="text-gray-400 hover:text-blue-500 text-xs px-1 py-1">編集</button>
              <button
                onClick={() => setDeleteTarget({ table: 'other_entries', id: e.id, label: `${e.date} ${isMobilizationFee(e) ? '回送費' : otherLabel[e.entry_type]}` })}
                className="text-gray-300 hover:text-red-400 text-lg leading-none px-1 py-1"
              >✕</button>
            </div>
          </div>
        ))}
      </div>
        </>
      )}

      {detailTab === 'docs' && (
        <>
      {/* ナビゲーション（新デザインでは4列の小さなボタンになる。globals.css の .project-nav） */}
      <div className="project-nav grid grid-cols-2 gap-2 mb-4">
        <Link href={`/projects/${id}/plan`}
          className="bg-white rounded-2xl border border-gray-100 shadow-sm p-3 flex flex-col items-center gap-1 hover:shadow-md transition active:scale-[0.98]">
          <span className="text-2xl">📊</span>
          <span className="font-medium text-xs text-gray-700">予算・工程</span>
          <span className="text-xs text-gray-400">計画管理</span>
        </Link>
        <Link href={`/projects/${id}/scrap`}
          className="bg-white rounded-2xl border border-gray-100 shadow-sm p-3 flex flex-col items-center gap-1 hover:shadow-md transition active:scale-[0.98]">
          <span className="text-2xl">♻️</span>
          <span className="font-medium text-xs text-gray-700">スクラップ</span>
          <span className="text-xs text-gray-400">写真・伝票記録</span>
        </Link>
        <Link href={`/projects/${id}/minutes`}
          className="bg-white rounded-2xl border border-gray-100 shadow-sm p-3 flex flex-col items-center gap-1 hover:shadow-md transition active:scale-[0.98]">
          <span className="text-2xl">📋</span>
          <span className="font-medium text-xs text-gray-700">議事録</span>
          <span className="text-xs text-gray-400">危険箇所・注意事項</span>
        </Link>
        <Link href={`/projects/${id}/ky`}
          className="bg-white rounded-2xl border border-gray-100 shadow-sm p-3 flex flex-col items-center gap-1 hover:shadow-md transition active:scale-[0.98]">
          <span className="text-2xl">🛡️</span>
          <span className="font-medium text-xs text-gray-700">KY活動</span>
          <span className="text-xs text-gray-400">写真記録</span>
        </Link>
        <Link href={`/projects/${id}/pipes`}
          className="bg-white rounded-2xl border border-gray-100 shadow-sm p-3 flex flex-col items-center gap-1 hover:shadow-md transition active:scale-[0.98]">
          <span className="text-2xl">🗺️</span>
          <span className="font-medium text-xs text-gray-700">管路図</span>
          <span className="text-xs text-gray-400">水道・ガス・電気</span>
        </Link>
        <Link href={`/projects/${id}/tools`}
          className="bg-white rounded-2xl border border-gray-100 shadow-sm p-3 flex flex-col items-center gap-1 hover:shadow-md transition active:scale-[0.98]">
          <span className="text-2xl">🧰</span>
          <span className="font-medium text-xs text-gray-700">使用道具</span>
          <span className="text-xs text-gray-400">貸出・返却</span>
        </Link>
      </div>

      {/* 建物情報（構造・階数・延床・建築年・用途・アスベスト） */}
      <BuildingInfo project={project} onSaved={load} />

      {/* 上空図面 */}
      <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4 mb-4">
        <div className="flex justify-between items-center mb-2">
          <h2 className="font-bold text-gray-700 text-sm">上空図面</h2>
          <div className="flex gap-2">
            {project.aerial_photo_url && (
              <button onClick={() => setShowAerial(v => !v)} className="text-xs text-blue-600">
                {showAerial ? '閉じる' : '表示'}
              </button>
            )}
            <label className={`text-xs px-2 py-1 rounded border cursor-pointer ${uploadingAerial ? 'text-gray-400' : 'text-blue-600'}`}>
              {uploadingAerial ? 'アップロード中...' : project.aerial_photo_url ? '差し替え' : 'アップロード'}
              <input ref={aerialInputRef} type="file" accept="image/*" className="hidden"
                disabled={uploadingAerial} onChange={handleAerialUpload} />
            </label>
          </div>
        </div>
        {!project.aerial_photo_url && (
          <p className="text-sm text-gray-400">図面がありません</p>
        )}
        {project.aerial_photo_url && showAerial && (
          <img src={project.aerial_photo_url} alt="上空図面"
            className="w-full rounded border mt-1" />
        )}
        {project.aerial_photo_url && !showAerial && (
          <p className="text-sm text-gray-500">図面あり（「表示」で確認）</p>
        )}
      </div>

      {/* 備考欄 */}
      <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4 mb-4">
        <div className="flex justify-between items-center mb-1">
          <h2 className="font-bold text-gray-700 text-sm">備考・メモ</h2>
          {!editNotes && (
            <button onClick={() => setEditNotes(true)} className="text-xs text-blue-600">編集</button>
          )}
        </div>
        {editNotes ? (
          <div className="flex flex-col gap-2">
            <textarea
              className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm resize-none"
              rows={3}
              value={notesValue}
              onChange={e => setNotesValue(e.target.value)}
              placeholder="特記事項、担当者名など"
            />
            <div className="flex gap-2">
              <button onClick={() => { setEditNotes(false); setNotesValue(project.notes ?? '') }}
                className="flex-1 py-1.5 border border-gray-200 rounded-xl text-sm text-gray-600">キャンセル</button>
              <button onClick={saveNotes}
                className="flex-1 py-1.5 bg-blue-600 text-white rounded-lg text-sm">保存</button>
            </div>
          </div>
        ) : (
          <p className="text-sm text-gray-600 whitespace-pre-wrap">
            {project.notes || <span className="text-gray-400">なし（タップして追加）</span>}
          </p>
        )}
      </div>

        </>
      )}
    </div>
  )
}
