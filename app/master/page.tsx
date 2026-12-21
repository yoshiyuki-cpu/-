'use client'
import { useEffect, useState } from 'react'
import { supabase, DisposalSite, WasteType, Vehicle, FuelPrice, SupportCompany } from '@/lib/supabase'
import Link from 'next/link'
import { useDesign, setDesign } from '@/lib/design'
import { useLayout, setLayout } from '@/lib/layout'
import BillingLink from '@/app/billing/BillingLink'
import MonthlyFuelPrices from './MonthlyFuelPrices'

type Worker = {
  id: number; name: string; company_name: string | null; email: string | null; is_foreman: boolean
  is_google_ads: boolean; is_x_pr: boolean
  line_user_id: string | null; line_link_code: string | null
  in_dispatch: boolean
  usage?: number
}
type ProjectOption = { id: number; name: string; status: 'active' | 'completed' }

// 書き込みに失敗したとき（電波が弱いなど）の知らせ。入れた内容は消さずに残すので、そのまま押し直せる
const SAVE_FAILED = '保存できませんでした。電波のよい所でもう一度お試しください。'

export default function MasterPage() {
  const [tab, setTab] = useState<'disposal' | 'worker' | 'support' | 'vehicle' | 'fuel'>('disposal')
  const [sites, setSites] = useState<DisposalSite[]>([])
  const [wasteTypes, setWasteTypes] = useState<(WasteType & { disposal_sites?: DisposalSite })[]>([])
  const [workers, setWorkers] = useState<Worker[]>([])
  const [activeProjects, setActiveProjects] = useState<ProjectOption[]>([])
  const [supports, setSupports] = useState<SupportCompany[]>([])
  const [newSupportName, setNewSupportName] = useState('')
  const [foremanProjectIds, setForemanProjectIds] = useState<Record<number, number[]>>({})
  const [vehicles, setVehicles] = useState<Vehicle[]>([])
  const [fuelPrices, setFuelPrices] = useState<FuelPrice[]>([])
  const [selectedSiteId, setSelectedSiteId] = useState<string>('')
  const [newSiteName, setNewSiteName] = useState('')
  const [newWaste, setNewWaste] = useState({ name: '', unit: 'kg', unit_price: '', entry_type: 'cost' })
  const [editingPrice, setEditingPrice] = useState<{ id: number; price: string } | null>(null)
  const [newWorker, setNewWorker] = useState({ name: '', company_name: '', email: '', is_foreman: false })
  const [editingWorkerId, setEditingWorkerId] = useState<number | null>(null)
  const [editingWorkerProjectIds, setEditingWorkerProjectIds] = useState<number[]>([])
  const [testSending, setTestSending] = useState<number | null>(null)
  const [testResult, setTestResult] = useState<{ id: number; text: string } | null>(null)
  const [newVehicle, setNewVehicle] = useState({ name: '', category: 'rental' as 'rental' | 'owned', default_price: '', unit: '日' })
  const [editingVehiclePrice, setEditingVehiclePrice] = useState<{ id: number; price: string } | null>(null)
  const [editingVehicleFee, setEditingVehicleFee] = useState<{ id: number; fee: string } | null>(null)
  const [editingFuelPrice, setEditingFuelPrice] = useState<{ id: number; price: string } | null>(null)
  // マスタの名前直し。記録は名前ではなくID（内部の番号）で紐づいているので、
  // 名前を変えても人工記録・廃材記録・原価などは一切壊れない
  const [editingName, setEditingName] = useState<{ table: string; id: number; column: string; value: string } | null>(null)

  useEffect(() => { loadAll() }, [])

  async function loadAll() {
    const [{ data: s }, { data: w }, { data: wk }, { data: v }, { data: fp }, { data: pj }, { data: fpj }, { data: sup }] = await Promise.all([
      supabase.from('disposal_sites').select('*').order('name'),
      supabase.from('waste_types').select('*, disposal_sites(name)').order('name'),
      supabase.from('workers').select('*').order('name'),
      supabase.from('vehicles').select('*').order('category').order('name'),
      supabase.from('fuel_prices').select('*').order('fuel_type'),
      supabase.from('projects').select('*').eq('status', 'active').order('name'),
      supabase.from('foreman_projects').select('worker_id, project_id'),
      supabase.from('support_companies').select('*').order('sort_order'),
    ])
    setSites(s ?? [])
    setWasteTypes((w as any) ?? [])
    setWorkers(wk ?? [])
    loadWorkerUsage(wk ?? [])
    setVehicles(v ?? [])
    setFuelPrices(fp ?? [])
    setActiveProjects((pj ?? []).filter((p: any) => !p.deleted_at))
    setSupports(sup ?? [])
    const grouped: Record<number, number[]> = {}
    ;(fpj ?? []).forEach((l: any) => {
      grouped[l.worker_id] = [...(grouped[l.worker_id] ?? []), l.project_id]
    })
    setForemanProjectIds(grouped)
  }

  async function saveName() {
    if (!editingName) return
    const value = editingName.value.trim()
    if (!value) return
    const { error } = await supabase.from(editingName.table)
      .update({ [editingName.column]: value }).eq('id', editingName.id)
    if (error) { alert('名前の修正に失敗しました。'); return }
    setEditingName(null)
    loadAll()
  }

  // 名前を押すと直せるようにする共通の表示。単価の編集と同じ操作感に揃えている
  function nameCell(table: string, id: number, column: string, current: string, extra?: React.ReactNode) {
    const on = editingName && editingName.table === table && editingName.id === id && editingName.column === column
    if (on) {
      return (
        <span className="flex items-center gap-1">
          <input autoFocus className="border border-gray-200 rounded-lg px-2 py-1 text-sm min-w-0 flex-1"
            value={editingName!.value}
            onChange={e => setEditingName({ ...editingName!, value: e.target.value })}
            onKeyDown={e => { if (e.key === 'Enter') saveName(); if (e.key === 'Escape') setEditingName(null) }} />
          <button onClick={saveName} className="text-blue-600 text-xs px-1">✓</button>
          <button onClick={() => setEditingName(null)} className="text-gray-400 text-xs px-1">✕</button>
        </span>
      )
    }
    return (
      <button onClick={() => setEditingName({ table, id, column, value: current })}
        className="text-left hover:text-blue-600">
        {current}{extra}
      </button>
    )
  }

  // 同名の作業員がいるとき、どちらが本来使っている人かを実績の多さで判断できるようにする
  async function loadWorkerUsage(list: Worker[]) {
    const counts = await Promise.all(list.map(async w => {
      const results = await Promise.all(
        ['labor_entries', 'dispatch_assignments', 'foreman_projects'].map(t =>
          supabase.from(t).select('*', { count: 'exact', head: true }).eq('worker_id', w.id)))
      return [w.id, results.reduce((sum, r) => sum + (r.count ?? 0), 0)] as const
    }))
    const map = new Map(counts)
    setWorkers(ws => ws.map(w => ({ ...w, usage: map.get(w.id) ?? w.usage })))
  }

  // 段取りに出すかどうか。退職者や事務の人を段取りから外す
  async function setInDispatch(w: Worker, next: boolean) {
    const { error } = await supabase.from('workers').update({ in_dispatch: next }).eq('id', w.id)
    if (error) { alert(`「${w.name}」の切り替えに失敗しました。`); return }
    setWorkers(ws => ws.map(x => x.id === w.id ? { ...x, in_dispatch: next } : x))
  }

  async function updateFuelPrice(id: number, price: string) {
    if (!price) return
    if (!(Number(price) > 0)) { alert('単価は0より大きい数字で入れてください。'); return }
    const { error } = await supabase.from('fuel_prices').update({ unit_price: Number(price), updated_at: new Date().toISOString() }).eq('id', id)
    if (error) { alert(SAVE_FAILED); return }
    setEditingFuelPrice(null)
    loadAll()
  }

  async function addSite() {
    if (!newSiteName) return
    const { error } = await supabase.from('disposal_sites').insert({ name: newSiteName })
    if (error) { alert(SAVE_FAILED); return }
    setNewSiteName('')
    loadAll()
  }

  // 廃材の金額は「単価×数量」だけで決まり、入力のときに直せない。
  // 空欄・0・マイナスで保存すると、その廃材の記録がすべて0円（やマイナス）で黙って残るので、0より大きい数字だけ受け付ける
  // （買取＝スクラップも、0円では収益にならないので同じ扱い）
  function validUnitPrice(price: string) {
    const n = Number(price)
    return price.trim() !== '' && Number.isFinite(n) && n > 0
  }

  async function addWasteType() {
    if (!selectedSiteId || !newWaste.name || !newWaste.unit_price) return
    if (!validUnitPrice(newWaste.unit_price)) { alert('単価は0より大きい数字で入れてください。'); return }
    const { error } = await supabase.from('waste_types').insert({
      disposal_site_id: Number(selectedSiteId),
      name: newWaste.name,
      unit: newWaste.unit,
      unit_price: Number(newWaste.unit_price),
      entry_type: newWaste.entry_type,
    })
    if (error) { alert(SAVE_FAILED); return }
    setNewWaste({ name: '', unit: 'kg', unit_price: '', entry_type: 'cost' })
    loadAll()
  }

  async function updatePrice(id: number, price: string) {
    if (!validUnitPrice(price)) { alert('単価は0より大きい数字で入れてください。'); return }
    const { error } = await supabase.from('waste_types').update({ unit_price: Number(price) }).eq('id', id)
    if (error) { alert(SAVE_FAILED); return }
    setEditingPrice(null)
    loadAll()
  }

  async function deleteSite(id: number) {
    if (!confirm('この処分場と関連する廃材種類をすべて削除しますか？')) return
    const { error } = await supabase.from('disposal_sites').delete().eq('id', id)
    if (error) {
      alert('この処分場は使用実績（廃材記録）があるため削除できません。先に現場側の記録を削除するか、廃材種類だけを使わないようにしてください。')
      return
    }
    loadAll()
  }

  async function deleteWasteType(id: number) {
    if (!confirm('この廃材種類を削除しますか？')) return
    const { error } = await supabase.from('waste_types').delete().eq('id', id)
    if (error) {
      alert('この廃材種類は使用実績（廃材記録）があるため削除できません。')
      return
    }
    loadAll()
  }

  async function addWorker() {
    if (!newWorker.name) return
    const { error } = await supabase.from('workers').insert({
      name: newWorker.name,
      company_name: newWorker.company_name || null,
      email: newWorker.email || null,
      is_foreman: newWorker.is_foreman,
      in_dispatch: true,
    })
    if (error) { alert(SAVE_FAILED); return }
    setNewWorker({ name: '', company_name: '', email: '', is_foreman: false })
    loadAll()
  }

  async function deleteWorker(id: number) {
    if (!confirm('この作業員を削除しますか？')) return
    const { error } = await supabase.from('workers').delete().eq('id', id)
    if (error) {
      alert('この作業員は使用実績（人工記録）があるため削除できません。')
      return
    }
    loadAll()
  }

  function startEditWorker(w: Worker) {
    setEditingWorkerId(w.id)
    setEditingWorkerProjectIds(foremanProjectIds[w.id] ?? [])
  }

  async function saveWorkerForeman(w: Worker, name: string, email: string, isForeman: boolean, isGoogleAds: boolean, isXPr: boolean) {
    // 名前は記録との紐づけに使っていない（IDで紐づく）ので、直しても記録は壊れない
    const nextName = name.trim() || w.name
    const { error } = await supabase.from('workers').update({
      name: nextName,
      email: email || null,
      is_foreman: isForeman,
      is_google_ads: isGoogleAds,
      is_x_pr: isXPr,
    }).eq('id', w.id)
    if (error) { alert(SAVE_FAILED); return }
    if (isForeman) {
      const { error: delErr } = await supabase.from('foreman_projects').delete().eq('worker_id', w.id)
      if (delErr) { alert('担当現場を保存できませんでした。電波のよい所でもう一度「保存」を押してください。'); return }
      if (editingWorkerProjectIds.length > 0) {
        const { error: insErr } = await supabase.from('foreman_projects').insert(
          editingWorkerProjectIds.map(project_id => ({ worker_id: w.id, project_id }))
        )
        // 消したあとに入れ直せなかった場合は担当現場が空になっているので、開いたまま押し直してもらう
        if (insErr) { alert('担当現場を保存できませんでした。電波のよい所でもう一度「保存」を押してください。'); return }
      }
    }
    setEditingWorkerId(null)
    loadAll()
  }

  function toggleEditingProject(id: number) {
    setEditingWorkerProjectIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id])
  }

  async function issueLineLinkCode(workerId: number) {
    const code = Math.random().toString(36).slice(2, 8).toUpperCase()
    const { error } = await supabase.from('workers').update({ line_link_code: code, line_user_id: null }).eq('id', workerId)
    if (error) { alert(SAVE_FAILED); return }
    loadAll()
  }

  async function unlinkLine(workerId: number) {
    if (!confirm('LINEとの連携を解除しますか？')) return
    const { error } = await supabase.from('workers').update({ line_user_id: null, line_link_code: null }).eq('id', workerId)
    if (error) { alert(SAVE_FAILED); return }
    loadAll()
  }

  async function sendTestNotification(workerId: number) {
    setTestSending(workerId)
    setTestResult(null)
    try {
      const res = await fetch('/api/notify-test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workerId }),
      })
      const data = await res.json()
      if (!res.ok) {
        setTestResult({ id: workerId, text: `失敗: ${data.error ?? 'エラー'}` })
      } else if (!data.hasEmail && !data.hasPush && !data.hasLine) {
        setTestResult({ id: workerId, text: 'メール・プッシュ通知・LINEのいずれも未登録のため送信できません。' })
      } else {
        const parts: string[] = []
        if (data.emailAttempted) parts.push(data.emailError ? `メール失敗(${data.emailError})` : 'メール送信済み')
        if (data.pushAttempted) parts.push(data.pushError ? `通知失敗(${data.pushError})` : '通知送信済み')
        if (data.lineAttempted) parts.push(data.lineError ? `LINE失敗(${data.lineError})` : 'LINE送信済み')
        setTestResult({ id: workerId, text: parts.join(' / ') })
      }
    } catch {
      setTestResult({ id: workerId, text: '失敗: 通信エラー' })
    }
    setTestSending(null)
  }

  async function addSupport() {
    if (!newSupportName) return
    const nextOrder = Math.max(0, ...supports.map(x => x.sort_order)) + 1
    const { error } = await supabase.from('support_companies').insert({ name: newSupportName, sort_order: nextOrder })
    if (error) { alert(SAVE_FAILED); return }
    setNewSupportName('')
    loadAll()
  }

  async function toggleSupportActive(s: SupportCompany) {
    const { error } = await supabase.from('support_companies').update({ active: !s.active }).eq('id', s.id)
    if (error) { alert(SAVE_FAILED); return }
    loadAll()
  }

  async function deleteSupport(s: SupportCompany) {
    // 応援先を消すと、DBの仕組み（cascade）でその応援先を使った過去の段取り（行き先と配員）まで一緒に消えてしまい、
    // DBは止めてくれない。先に使った日数を数えて、使っていれば消さずに「使わない」へ案内する
    const { count, error: countErr } = await supabase.from('dispatch_groups')
      .select('id', { count: 'exact', head: true }).eq('support_company_id', s.id)
    if (countErr) { alert('確かめられませんでした。電波のよい所でもう一度お試しください。'); return }
    if ((count ?? 0) > 0) {
      alert(`「${s.name}」は過去${count}日ぶんの段取りで使われているため削除できません。\n使わなくなったら「使わない」に切り替えてください。`)
      return
    }
    if (!confirm(`「${s.name}」を削除しますか？`)) return
    const { error } = await supabase.from('support_companies').delete().eq('id', s.id)
    if (error) { alert('削除できませんでした。もう一度お試しください。'); return }
    loadAll()
  }

  async function addVehicle() {
    if (!newVehicle.name) return
    const { error } = await supabase.from('vehicles').insert({
      name: newVehicle.name,
      category: newVehicle.category,
      default_price: newVehicle.default_price ? Number(newVehicle.default_price) : null,
      unit: newVehicle.unit || '日',
    })
    if (error) { alert(SAVE_FAILED); return }
    setNewVehicle({ name: '', category: 'rental', default_price: '', unit: '日' })
    loadAll()
  }

  async function updateVehiclePrice(id: number, price: string) {
    const { error } = await supabase.from('vehicles').update({ default_price: price ? Number(price) : null }).eq('id', id)
    if (error) { alert(SAVE_FAILED); return }
    setEditingVehiclePrice(null)
    loadAll()
  }

  async function updateVehicleFee(id: number, fee: string) {
    // 「0」は「回送費なし」として登録したいので、空欄だけを未登録として扱う
    const value = fee.trim() === '' ? null : Number(fee)
    const { error } = await supabase.from('vehicles').update({ default_mobilization_fee: value }).eq('id', id)
    if (error) {
      alert(error.message.includes('default_mobilization_fee')
        ? '回送費の準備がまだです。Supabaseで supabase-schema-vehicle-mobilization-fee.sql を実行してください。'
        : '回送費を保存できませんでした。')
      return
    }
    setEditingVehicleFee(null)
    loadAll()
  }

  async function deleteVehicle(id: number) {
    if (!confirm('この車両・重機を削除しますか？')) return
    const { error } = await supabase.from('vehicles').delete().eq('id', id)
    if (error) {
      alert('この車両・重機は使用実績（車両代記録）があるため削除できません。')
      return
    }
    loadAll()
  }

  // 同名の作業員がいると、どちらを設定したのか分からなくなるので印を付ける
  const dupWorkerNames = new Set(
    Object.entries(workers.reduce((acc, w) => {
      const k = w.name.trim(); acc[k] = (acc[k] ?? 0) + 1; return acc
    }, {} as Record<string, number>)).filter(([, n]) => n > 1).map(([k]) => k))

  const filteredWaste = selectedSiteId
    ? wasteTypes.filter(w => String(w.disposal_site_id) === selectedSiteId)
    : wasteTypes

  const design = useDesign()
  const layout = useLayout()

  const tabClass = (t: string) =>
    `shrink-0 whitespace-nowrap px-3.5 py-2 rounded-full text-sm font-medium transition ${tab === t ? 'bg-blue-600 text-white shadow-sm' : 'bg-white text-gray-500 border border-gray-200'}`

  return (
    <div>
      <h1 className="text-xl font-bold mb-3">その他・マスタ</h1>
      {/* 横に並べると390px幅で文字が縦に割れていたので、横スクロールにして1行に収める */}
      <div className="flex gap-1.5 mb-3 overflow-x-auto pb-1 -mx-4 px-4">
        <BillingLink />
        <Link href="/usage" className="shrink-0 whitespace-nowrap text-sm text-blue-600 border border-gray-200 bg-white rounded-full px-3 py-1.5">📊 利用状況</Link>
        <Link href="/tools" className="shrink-0 whitespace-nowrap text-sm text-blue-600 border border-gray-200 bg-white rounded-full px-3 py-1.5">🧰 置き場道具</Link>
        <Link href="/vehicles" className="shrink-0 whitespace-nowrap text-sm text-blue-600 border border-gray-200 bg-white rounded-full px-3 py-1.5">🚜 車両の点検</Link>
        <Link href="/notifications" className="shrink-0 whitespace-nowrap text-sm text-blue-600 border border-gray-200 bg-white rounded-full px-3 py-1.5">🔔 通知設定</Link>
        <Link href="/line-reports" className="shrink-0 whitespace-nowrap text-sm text-blue-600 border border-gray-200 bg-white rounded-full px-3 py-1.5">💬 LINE報告</Link>
        <Link href="/reflection" className="shrink-0 whitespace-nowrap text-sm text-blue-600 border border-gray-200 bg-white rounded-full px-3 py-1.5">🔒 振り返り</Link>
        <Link href="/report" className="shrink-0 whitespace-nowrap text-sm text-blue-600 border border-gray-200 bg-white rounded-full px-3 py-1.5">📈 月次レポート</Link>
        <Link href="/disposal" className="shrink-0 whitespace-nowrap text-sm text-blue-600 border border-gray-200 bg-white rounded-full px-3 py-1.5">🚛 処分場・車両などの月の合計</Link>
        <Link href="/audit" className="shrink-0 whitespace-nowrap text-sm text-blue-600 border border-gray-200 bg-white rounded-full px-3 py-1.5">🧾 操作の記録</Link>
      </div>

      {/* 画面の組み立ての切り替え（2026-09）。端末ごとに効き、記録には触らない */}
      <div className="flex items-center justify-between bg-white border border-gray-100 rounded-xl px-3 py-2 mb-2">
        <div>
          <p className="text-sm font-medium">ホームと下の帯</p>
          <p className="text-[11px] text-gray-400">
            {layout === 'classic' ? '前の画面（ホームが現場の一覧）' : '新しい画面（ホームが「今日」、下の帯が4個）'}
          </p>
        </div>
        <button onClick={() => setLayout(layout === 'classic' ? 'today' : 'classic')}
          className={`text-xs px-3 py-1.5 rounded-full border font-medium ${layout === 'classic' ? 'bg-blue-600 text-white border-blue-600' : 'border-gray-300 text-gray-600 bg-white'}`}>
          {layout === 'classic' ? '新しい画面にする' : '前の画面に戻す'}
        </button>
      </div>

      {/* 見た目の切り替え。端末ごとに効き、記録には触らない */}
      <div className="flex items-center justify-between bg-white border border-gray-100 rounded-xl px-3 py-2 mb-4">
        <div>
          <p className="text-sm font-medium">画面の見た目</p>
          <p className="text-[11px] text-gray-400">
            {design === 'v2' ? '新しいデザインで表示中（この端末だけ）' : '従来のデザインで表示中'}
          </p>
        </div>
        <button onClick={() => setDesign(design === 'v2' ? 'v1' : 'v2')}
          className={`text-xs px-3 py-1.5 rounded-full border font-medium ${design === 'v2' ? 'border-gray-300 text-gray-600 bg-white' : 'bg-blue-600 text-white border-blue-600'}`}>
          {design === 'v2' ? '従来に戻す' : '新しいデザインを試す'}
        </button>
      </div>

      <div className="flex gap-1.5 mb-4 overflow-x-auto pb-1">
        <button className={tabClass('disposal')} onClick={() => setTab('disposal')}>処分場・廃材</button>
        <button className={tabClass('worker')} onClick={() => setTab('worker')}>作業員</button>
        <button className={tabClass('support')} onClick={() => setTab('support')}>応援先</button>
        <button className={tabClass('vehicle')} onClick={() => setTab('vehicle')}>車両・重機</button>
        <button className={tabClass('fuel')} onClick={() => setTab('fuel')}>燃料単価</button>
      </div>

      {tab === 'disposal' && (
        <>
          <section className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4 mb-4">
            <h2 className="font-bold mb-3 text-gray-700">処分場</h2>
            <div className="flex gap-2 mb-3">
              <input className="flex-1 min-w-0 border border-gray-200 rounded-xl px-3 py-2 text-sm" value={newSiteName}
                onChange={e => setNewSiteName(e.target.value)} placeholder="新しい処分場名" />
              <button onClick={addSite} className="bg-blue-600 text-white px-3 py-2 rounded-lg text-sm">追加</button>
            </div>
            <div className="flex flex-col gap-1">
              {sites.map(s => (
                <div key={s.id} className="flex justify-between items-center text-sm py-1 border-b last:border-0">
                  {nameCell('disposal_sites', s.id, 'name', s.name)}
                  <button onClick={() => deleteSite(s.id)} className="text-gray-300 hover:text-red-400 text-xs">削除</button>
                </div>
              ))}
            </div>
          </section>

          <section className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4 mb-4">
            <h2 className="font-bold mb-3 text-gray-700">廃材種類・単価</h2>
            <div className="mb-3">
              <label className="block text-sm font-medium mb-1">処分場で絞り込み</label>
              <select className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm" value={selectedSiteId}
                onChange={e => setSelectedSiteId(e.target.value)}>
                <option value="">すべて</option>
                {sites.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>
            {selectedSiteId && (
              <div className="border border-gray-200 rounded-xl p-3 mb-3 bg-gray-50">
                <p className="text-sm font-medium mb-2">新規廃材種類を追加</p>
                <div className="flex flex-col gap-2">
                  <input className="border border-gray-200 rounded-xl px-3 py-1 text-sm" value={newWaste.name}
                    onChange={e => setNewWaste({ ...newWaste, name: e.target.value })} placeholder="廃材名" />
                  <div className="flex gap-2">
                    <select className="flex-1 border border-gray-200 rounded-xl px-2 py-1 text-sm" value={newWaste.unit}
                      onChange={e => setNewWaste({ ...newWaste, unit: e.target.value })}>
                      <option value="kg">kg</option>
                      <option value="トン">トン</option>
                      <option value="㎥">㎥</option>
                      <option value="枚">枚</option>
                      <option value="台">台</option>
                      <option value="本">本</option>
                    </select>
                    <select className="flex-1 border border-gray-200 rounded-xl px-2 py-1 text-sm" value={newWaste.entry_type}
                      onChange={e => setNewWaste({ ...newWaste, entry_type: e.target.value })}>
                      <option value="cost">処分費（支払）</option>
                      <option value="revenue">スクラップ（収益）</option>
                    </select>
                  </div>
                  <div className="flex gap-2">
                    <input type="number" inputMode="decimal" step="0.01" className="flex-1 min-w-0 border border-gray-200 rounded-xl px-3 py-1 text-sm" value={newWaste.unit_price}
                      onChange={e => setNewWaste({ ...newWaste, unit_price: e.target.value })} placeholder="単価（円、小数可）" />
                    <button onClick={addWasteType} className="bg-blue-600 text-white px-3 py-1 rounded-lg text-sm">追加</button>
                  </div>
                </div>
              </div>
            )}
            <div className="flex flex-col gap-1">
              {filteredWaste.map(w => (
                <div key={w.id} className="flex justify-between items-center text-sm py-2 border-b last:border-0">
                  <div>
                    <span className="text-gray-500 text-xs">{(w as any).disposal_sites?.name}　</span>
                    {nameCell('waste_types', w.id, 'name', w.name)}
                    <span className={`text-xs ml-1 px-1 rounded ${w.entry_type === 'revenue' ? 'bg-blue-100 text-blue-700' : 'bg-gray-100 text-gray-600'}`}>
                      {w.entry_type === 'revenue' ? '収益' : '処分費'}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    {editingPrice?.id === w.id ? (
                      <div className="flex items-center gap-1">
                        <input type="number" inputMode="decimal" step="0.01" className="border border-gray-200 rounded-xl px-2 py-1 text-sm w-24"
                          value={editingPrice.price}
                          onChange={e => setEditingPrice({ ...editingPrice, price: e.target.value })} />
                        <span className="text-xs text-gray-500">円/{w.unit}</span>
                        <button onClick={() => updatePrice(w.id, editingPrice.price)} className="text-blue-600 text-xs">✓</button>
                        <button onClick={() => setEditingPrice(null)} className="text-gray-400 text-xs">✕</button>
                      </div>
                    ) : (
                      <button onClick={() => setEditingPrice({ id: w.id, price: String(w.unit_price) })}
                        className="text-sm text-gray-700 hover:text-blue-600">
                        {w.unit_price.toLocaleString()}円/{w.unit}
                      </button>
                    )}
                    <button onClick={() => deleteWasteType(w.id)} className="text-gray-300 hover:text-red-400 text-xs">削除</button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        </>
      )}

      {tab === 'worker' && (
        <section className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4">
          <h2 className="font-bold mb-3 text-gray-700">作業員</h2>
          <p className="text-xs text-gray-500 mb-3">
            作業員の設定はここでまとめて管理します。「段取りに出す」を外すと段取りの候補から消えます。
            「職長」に設定すると担当現場を選べます。担当現場のある職長には、朝7:50に議事録・KY活動、夕方17:30に工事台帳記入・写真貼り付けのリマインダーが届きます。
            「広報の担当」を設定した集客担当には、夕方17:30にGoogle広告・Xの依頼が届きます。
            メールはここでアドレスを登録すれば届きます。スマホのプッシュ通知を使う場合は、本人の端末で
            <Link href="/notifications" className="text-blue-600 underline">通知設定</Link>ページを開いて有効にしてもらってください。
          </p>
          <div className="border border-gray-200 rounded-xl p-3 mb-3 bg-gray-50">
            <p className="text-sm font-medium mb-2">新規作業員を追加</p>
            <div className="flex flex-col gap-2">
              <input className="border border-gray-200 rounded-xl px-3 py-2 text-sm" value={newWorker.name}
                onChange={e => setNewWorker({ ...newWorker, name: e.target.value })} placeholder="作業員名" />
              <input className="border border-gray-200 rounded-xl px-3 py-2 text-sm" value={newWorker.company_name}
                onChange={e => setNewWorker({ ...newWorker, company_name: e.target.value })} placeholder="協力会社名（任意）" />
              <input type="email" className="border border-gray-200 rounded-xl px-3 py-2 text-sm" value={newWorker.email}
                onChange={e => setNewWorker({ ...newWorker, email: e.target.value })} placeholder="メールアドレス（任意）" />
              <label className="flex items-center gap-2 text-sm text-gray-600">
                <input type="checkbox" checked={newWorker.is_foreman}
                  onChange={e => setNewWorker({ ...newWorker, is_foreman: e.target.checked })} />
                職長として登録する
              </label>
              <button onClick={addWorker} className="bg-blue-600 text-white py-2 rounded-lg text-sm">追加</button>
            </div>
          </div>
          <div className="flex flex-col gap-1">
            {workers.map(w => (
              <div key={w.id} className="py-2 border-b last:border-0">
                <div className="flex justify-between items-center text-sm">
                  <span>
                    {w.name}
                    {w.company_name && <span className="text-gray-500 ml-1">（{w.company_name}）</span>}
                    {w.is_foreman && <span className="text-xs ml-1 px-1.5 py-0.5 rounded bg-amber-100 text-amber-700">職長</span>}
                    {w.is_google_ads && <span className="text-xs ml-1 px-1.5 py-0.5 rounded bg-sky-100 text-sky-700">Google広告</span>}
                    {w.is_x_pr && <span className="text-xs ml-1 px-1.5 py-0.5 rounded bg-gray-800 text-white">X</span>}
                    {!w.in_dispatch && <span className="text-xs ml-1 px-1.5 py-0.5 rounded bg-gray-100 text-gray-500">段取り外</span>}
                    {dupWorkerNames.has(w.name.trim()) && <span className="text-xs ml-1 px-1.5 py-0.5 rounded bg-red-100 text-red-700">同名あり</span>}
                  </span>
                  <div className="flex items-center gap-2">
                    <button onClick={() => startEditWorker(w)} className="text-blue-600 text-xs">設定</button>
                    <button onClick={() => deleteWorker(w.id)} className="text-gray-300 hover:text-red-400 text-xs">削除</button>
                  </div>
                </div>
                <p className="text-xs text-gray-400 mt-0.5">
                  {w.usage === undefined ? '実績を確認中…' : `実績${w.usage}件`}
                  {w.email && ` · ${w.email}`}
                </p>

                {editingWorkerId === w.id && (
                  <div className="mt-2 border border-gray-200 rounded-xl p-3 bg-gray-50 flex flex-col gap-2">
                    <div>
                      <label className="block text-xs text-gray-500 mb-1">名前</label>
                      <input className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm" defaultValue={w.name}
                        id={`name-${w.id}`} placeholder="作業員名" />
                      <p className="text-xs text-gray-400 mt-1">
                        名前を直しても人工記録や原価はそのまま残ります。
                      </p>
                    </div>
                    <input type="email" className="border border-gray-200 rounded-xl px-3 py-2 text-sm" defaultValue={w.email ?? ''}
                      id={`email-${w.id}`} placeholder="メールアドレス" />
                    <label className="flex items-center gap-2 text-sm text-gray-600">
                      <input type="checkbox" checked={w.in_dispatch}
                        onChange={e => setInDispatch(w, e.target.checked)} />
                      段取りに出す
                    </label>
                    <p className="text-xs text-gray-500 -mt-1">
                      事務の人や辞めた人はチェックを外してください。段取りの候補に出なくなります。
                      出面などの他の画面と過去の記録はそのまま残ります。
                    </p>
                    <label className="flex items-center gap-2 text-sm text-gray-600">
                      <input type="checkbox" defaultChecked={w.is_foreman} id={`foreman-${w.id}`} />
                      職長として登録する
                    </label>
                    <div>
                      <p className="text-xs text-gray-500 mb-1">広報の担当（夕方17:30に依頼が届きます）</p>
                      <div className="flex flex-col gap-1">
                        <label className="flex items-center gap-2 text-sm text-gray-600">
                          <input type="checkbox" defaultChecked={w.is_google_ads} id={`gads-${w.id}`} />
                          Google広告の掲載
                        </label>
                        <label className="flex items-center gap-2 text-sm text-gray-600">
                          <input type="checkbox" defaultChecked={w.is_x_pr} id={`xpr-${w.id}`} />
                          X（旧Twitter）への投稿
                        </label>
                      </div>
                    </div>
                    <div>
                      <p className="text-xs text-gray-500 mb-1">担当現場（アクティブな現場のみ表示）</p>
                      <div className="flex flex-col gap-1">
                        {activeProjects.length === 0 && <p className="text-xs text-gray-400">アクティブな現場がありません</p>}
                        {activeProjects.map(p => (
                          <label key={p.id} className="flex items-center gap-2 text-sm">
                            <input type="checkbox" checked={editingWorkerProjectIds.includes(p.id)}
                              onChange={() => toggleEditingProject(p.id)} />
                            {p.name}
                          </label>
                        ))}
                      </div>
                    </div>
                    <div>
                      <p className="text-xs text-gray-500 mb-1">LINE通知連携</p>
                      {w.line_user_id ? (
                        <div className="flex items-center justify-between text-sm bg-green-50 border border-green-200 rounded-lg px-3 py-2">
                          <span className="text-green-700">連携済み</span>
                          <button onClick={() => unlinkLine(w.id)} className="text-xs text-gray-400 hover:text-red-400">解除</button>
                        </div>
                      ) : w.line_link_code ? (
                        <div className="text-sm bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                          <p className="text-gray-600 mb-1">本人にLINE公式アカウントを友達追加してもらい、下のコードをそのままトークで送ってもらってください。</p>
                          <p className="font-mono text-lg font-bold text-amber-700">{w.line_link_code}</p>
                          <button onClick={() => issueLineLinkCode(w.id)} className="text-xs text-blue-600 mt-1">コードを再発行</button>
                        </div>
                      ) : (
                        <button onClick={() => issueLineLinkCode(w.id)} className="text-sm border border-gray-300 text-gray-600 rounded-lg px-3 py-2 w-full">
                          連携コードを発行する
                        </button>
                      )}
                    </div>
                    <div className="flex gap-2">
                      <button
                        onClick={() => {
                          const nameInput = document.getElementById(`name-${w.id}`) as HTMLInputElement
                          const emailInput = document.getElementById(`email-${w.id}`) as HTMLInputElement
                          const foremanInput = document.getElementById(`foreman-${w.id}`) as HTMLInputElement
                          const gadsInput = document.getElementById(`gads-${w.id}`) as HTMLInputElement
                          const xprInput = document.getElementById(`xpr-${w.id}`) as HTMLInputElement
                          saveWorkerForeman(w, nameInput.value, emailInput.value, foremanInput.checked, gadsInput.checked, xprInput.checked)
                        }}
                        className="flex-1 bg-blue-600 text-white py-2 rounded-lg text-sm">保存</button>
                      <button onClick={() => setEditingWorkerId(null)} className="flex-1 border border-gray-300 text-gray-600 py-2 rounded-lg text-sm">キャンセル</button>
                    </div>
                    <button onClick={() => sendTestNotification(w.id)} disabled={testSending === w.id}
                      className="border border-blue-300 text-blue-600 py-2 rounded-lg text-sm disabled:opacity-50">
                      {testSending === w.id ? '送信中...' : '📧 テスト送信（保存済みの内容へ）'}
                    </button>
                    {testResult?.id === w.id && (
                      <p className="text-xs text-gray-600">{testResult.text}</p>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {tab === 'support' && (
        <section className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4">
          <h2 className="font-bold mb-3 text-gray-700">応援先</h2>
          <p className="text-xs text-gray-500 mb-3">
            他社へ人を貸す応援先です。ここに登録した会社が<Link href="/dispatch" className="text-blue-600 underline">段取り</Link>画面の行き先に並びます。
            過去の段取りで使った応援先は削除できないので、使わなくなったら「使わない」に切り替えてください。
          </p>
          <div className="flex gap-2 mb-3">
            <input className="flex-1 min-w-0 border border-gray-200 rounded-xl px-3 py-2 text-sm" value={newSupportName}
              onChange={e => setNewSupportName(e.target.value)} placeholder="応援先の会社名" />
            <button onClick={addSupport} className="bg-blue-600 text-white px-3 py-2 rounded-lg text-sm">追加</button>
          </div>
          <div className="flex flex-col gap-1">
            {supports.length === 0 && <p className="text-sm text-gray-400">登録なし</p>}
            {supports.map(s => (
              <div key={s.id} className="flex justify-between items-center text-sm py-2 border-b last:border-0">
                <span className={s.active ? '' : 'text-gray-400 line-through'}>
                  {nameCell('support_companies', s.id, 'name', s.name)}
                </span>
                <div className="flex items-center gap-2">
                  <button onClick={() => toggleSupportActive(s)} className="text-xs text-blue-600">
                    {s.active ? '使わない' : '使う'}
                  </button>
                  <button onClick={() => deleteSupport(s)} className="text-gray-300 hover:text-red-400 text-xs">削除</button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {tab === 'vehicle' && (
        <section className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4">
          <h2 className="font-bold mb-3 text-gray-700">車両・重機</h2>
          <p className="text-xs text-gray-500 mb-3">
            単価を設定すると入力画面で自動入力されますが、その場での金額変更もできます。月極リースなど金額が変動する場合は単価を空欄のままにできます。
          </p>
          <p className="text-xs text-gray-500 mb-3">
            回送費は、現場でその重機を初めて車両代に記録するときに自動入力されます。自走するトラックなど回送費がかからない車両は「0」を入れると入力を求められなくなります。
          </p>
          <div className="border border-gray-200 rounded-xl p-3 mb-3 bg-gray-50">
            <p className="text-sm font-medium mb-2">新規車両・重機を追加</p>
            <div className="flex flex-col gap-2">
              <input className="border border-gray-200 rounded-xl px-3 py-2 text-sm" value={newVehicle.name}
                onChange={e => setNewVehicle({ ...newVehicle, name: e.target.value })} placeholder="車両・重機名" />
              <div className="flex gap-2">
                <button type="button" onClick={() => setNewVehicle({ ...newVehicle, category: 'rental' })}
                  className={`flex-1 py-2 rounded border text-sm font-medium ${newVehicle.category === 'rental' ? 'bg-blue-600 text-white border-blue-600' : 'border-gray-300 text-gray-600'}`}>
                  リース
                </button>
                <button type="button" onClick={() => setNewVehicle({ ...newVehicle, category: 'owned' })}
                  className={`flex-1 py-2 rounded border text-sm font-medium ${newVehicle.category === 'owned' ? 'bg-blue-600 text-white border-blue-600' : 'border-gray-300 text-gray-600'}`}>
                  自社
                </button>
              </div>
              <div className="flex gap-2">
                <input type="number" inputMode="decimal" step="0.01" className="flex-1 min-w-0 border border-gray-200 rounded-xl px-3 py-1 text-sm" value={newVehicle.default_price}
                  onChange={e => setNewVehicle({ ...newVehicle, default_price: e.target.value })} placeholder="基本単価（円・任意）" />
                <input className="w-20 border border-gray-200 rounded-xl px-3 py-1 text-sm" value={newVehicle.unit}
                  onChange={e => setNewVehicle({ ...newVehicle, unit: e.target.value })} placeholder="単位" />
              </div>
              <button onClick={addVehicle} className="bg-blue-600 text-white py-2 rounded-lg text-sm">追加</button>
            </div>
          </div>

          {(['rental', 'owned'] as const).map(cat => (
            <div key={cat} className="mb-3">
              <p className="text-xs font-semibold text-gray-500 mb-1">{cat === 'rental' ? 'リース' : '自社'}</p>
              {vehicles.filter(v => v.category === cat).length === 0 && (
                <p className="text-sm text-gray-400 pb-2">登録なし</p>
              )}
              <div className="flex flex-col gap-1">
                {vehicles.filter(v => v.category === cat).map(v => (
                  <div key={v.id} className="text-sm py-2 border-b last:border-0">
                    <div className="flex justify-between items-center">
                      {nameCell('vehicles', v.id, 'name', v.name)}
                      <button onClick={() => deleteVehicle(v.id)} className="text-gray-300 hover:text-red-400 text-xs">削除</button>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-1">
                      <div className="flex items-center gap-1">
                        <span className="text-xs text-gray-400">単価</span>
                        {editingVehiclePrice?.id === v.id ? (
                          <>
                            <input type="number" inputMode="decimal" step="0.01" className="border border-gray-200 rounded-xl px-2 py-1 text-sm w-24"
                              value={editingVehiclePrice.price}
                              onChange={e => setEditingVehiclePrice({ ...editingVehiclePrice, price: e.target.value })} />
                            <span className="text-xs text-gray-500">円/{v.unit}</span>
                            <button onClick={() => updateVehiclePrice(v.id, editingVehiclePrice.price)} className="text-blue-600 text-xs">✓</button>
                            <button onClick={() => setEditingVehiclePrice(null)} className="text-gray-400 text-xs">✕</button>
                          </>
                        ) : (
                          <button onClick={() => setEditingVehiclePrice({ id: v.id, price: v.default_price ? String(v.default_price) : '' })}
                            className="text-sm text-gray-700 hover:text-blue-600">
                            {v.default_price ? `${v.default_price.toLocaleString()}円/${v.unit}` : '未設定'}
                          </button>
                        )}
                      </div>
                      <div className="flex items-center gap-1">
                        <span className="text-xs text-gray-400">回送費</span>
                        {editingVehicleFee?.id === v.id ? (
                          <>
                            <input type="number" inputMode="decimal" step="0.01" className="border border-gray-200 rounded-xl px-2 py-1 text-sm w-24"
                              value={editingVehicleFee.fee}
                              onChange={e => setEditingVehicleFee({ ...editingVehicleFee, fee: e.target.value })} />
                            <span className="text-xs text-gray-500">円</span>
                            <button onClick={() => updateVehicleFee(v.id, editingVehicleFee.fee)} className="text-blue-600 text-xs">✓</button>
                            <button onClick={() => setEditingVehicleFee(null)} className="text-gray-400 text-xs">✕</button>
                          </>
                        ) : (
                          <button onClick={() => setEditingVehicleFee({ id: v.id, fee: v.default_mobilization_fee != null ? String(v.default_mobilization_fee) : '' })}
                            className="text-sm text-gray-700 hover:text-blue-600">
                            {v.default_mobilization_fee != null
                              ? (v.default_mobilization_fee === 0 ? 'なし' : `${v.default_mobilization_fee.toLocaleString()}円`)
                              : '未設定'}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </section>
      )}

      {tab === 'fuel' && <MonthlyFuelPrices />}
      {tab === 'fuel' && (
        <section className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4">
          <h2 className="font-bold mb-3 text-gray-700">基本単価（予備）</h2>
          <p className="text-xs text-gray-500 mb-3">
            上の月ごとの単価がまだ一度も入っていないときだけ使います。記録入力の画面では、その場で単価を上書きすることもできます。
          </p>
          <div className="flex flex-col gap-1">
            {fuelPrices.map(fp => (
              <div key={fp.id} className="flex justify-between items-center text-sm py-2 border-b last:border-0">
                <span>{fp.fuel_type}</span>
                {editingFuelPrice?.id === fp.id ? (
                  <div className="flex items-center gap-1">
                    <input type="number" inputMode="decimal" step="0.01" className="border border-gray-200 rounded-xl px-2 py-1 text-sm w-24"
                      value={editingFuelPrice.price}
                      onChange={e => setEditingFuelPrice({ ...editingFuelPrice, price: e.target.value })} />
                    <span className="text-xs text-gray-500">円/L</span>
                    <button onClick={() => updateFuelPrice(fp.id, editingFuelPrice.price)} className="text-blue-600 text-xs">✓</button>
                    <button onClick={() => setEditingFuelPrice(null)} className="text-gray-400 text-xs">✕</button>
                  </div>
                ) : (
                  <button onClick={() => setEditingFuelPrice({ id: fp.id, price: String(fp.unit_price) })}
                    className="text-sm text-gray-700 hover:text-blue-600">
                    {fp.unit_price.toLocaleString()}円/L
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

    </div>
  )
}
