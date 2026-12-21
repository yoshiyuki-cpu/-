'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { supabase, Vehicle, VehicleCheck, VehicleCheckItem, VehiclePhoto } from '@/lib/supabase'
import { jstToday } from '@/lib/date'
import { useDeviceUser, OWNER_USER } from '@/lib/user'
import { logAction } from '@/lib/audit'
import { VEHICLE_SQL_MESSAGE, KIND_LABEL, TARGET_LABEL, vehicleName, badItems, timeLabel, dateLabel } from '@/lib/vehicleCheck'
import { isMissingTable, LOAD_FAILED_MESSAGE } from '@/lib/grease'

// 車両の点検（2026-12 社長の依頼）。車両管理の LINE グループに毎朝届くボタンから開く。
// ・車両・重機ごとに、今日の始業点検が済んだか（異常があったか）を並べる。押すとその車両の点検表と写真
// ・LINE に送られて、まだどの車両か決まっていない写真に車両を付ける
// ・点検の項目は社長が足したり外したりできる（外した項目は消さずに残す。過去の記録の名前を守るため）
export default function VehiclesPage() {
  const user = useDeviceUser()
  const isOwner = user?.id === OWNER_USER.id
  const today = jstToday()
  const [vehicles, setVehicles] = useState<Vehicle[]>([])
  const [checks, setChecks] = useState<VehicleCheck[]>([])
  const [items, setItems] = useState<VehicleCheckItem[]>([])
  const [loosePhotos, setLoosePhotos] = useState<VehiclePhoto[]>([])
  const [needsSetup, setNeedsSetup] = useState(false)
  // 電波が弱いなどで読めなかったとき。「準備がまだ（SQLを実行して）」とは出さず、読み直せるようにする
  const [loadFailed, setLoadFailed] = useState(false)
  const [loading, setLoading] = useState(true)
  const [message, setMessage] = useState('')
  const [showItems, setShowItems] = useState(false)
  const [newItem, setNewItem] = useState({ label: '', target: 'all' as VehicleCheckItem['target'] })
  const [assign, setAssign] = useState<Record<number, string>>({})
  const busy = useRef(false)
  const [saving, setSaving] = useState(false)

  // 読むだけの部分と、画面に入れる部分を分ける（画面を閉じた後に返ってきた分は捨てる）
  const fetchData = useCallback(async () => {
    const [vr, ck, it, ph] = await Promise.all([
      supabase.from('vehicles').select('*').order('name'),
      supabase.from('vehicle_checks').select('*').eq('date', today).order('created_at', { ascending: false }),
      supabase.from('vehicle_check_items').select('*').order('sort_order'),
      supabase.from('vehicle_photos').select('*').is('vehicle_id', null).is('note', null).order('created_at', { ascending: false }).limit(30),
    ])
    return { v: vr.data, vErr: vr.error, ck, it, ph }
  }, [today])

  const apply = useCallback(({ v, vErr, ck, it, ph }: Awaited<ReturnType<typeof fetchData>>) => {
    // 表が無いときだけ「準備がまだ」。それ以外の失敗は読み込めなかったとして案内する
    const errors = [vErr, ck.error, it.error, ph.error]
    const missing = errors.some(e => isMissingTable(e))
    setNeedsSetup(missing)
    setLoadFailed(!missing && errors.some(e => !!e))
    // 自社の車両を先に
    setVehicles(((v ?? []) as Vehicle[]).sort((a, b) => Number(b.category === 'owned') - Number(a.category === 'owned') || a.name.localeCompare(b.name, 'ja')))
    setChecks((ck.data ?? []) as VehicleCheck[])
    setItems((it.data ?? []) as VehicleCheckItem[])
    setLoosePhotos((ph.data ?? []) as VehiclePhoto[])
    setLoading(false)
  }, [])
  async function load() { apply(await fetchData()) }

  useEffect(() => {
    let cancelled = false
    fetchData().then(d => { if (!cancelled) apply(d) })
    return () => { cancelled = true }
  }, [fetchData, apply])

  // 押した瞬間に止めて、二度押しで2回送らない
  async function run(fn: () => Promise<string | null>) {
    if (busy.current) return
    busy.current = true; setSaving(true); setMessage('')
    const err = await fn()
    busy.current = false; setSaving(false)
    if (err) setMessage(err)
    else await load()
  }

  function addItem(e: React.FormEvent) {
    e.preventDefault()
    const label = newItem.label.trim()
    if (!label) return
    run(async () => {
      const maxOrder = items.reduce((m, i) => Math.max(m, i.sort_order), 0)
      const { error } = await supabase.from('vehicle_check_items').insert({ label, target: newItem.target, sort_order: maxOrder + 10 })
      if (error) return '項目を足せませんでした。もう一度お試しください。'
      logAction(supabase, 'create', 'vehicle_check_items', null, `始業点検の項目を足した：${label}（${TARGET_LABEL[newItem.target]}）`)
      setNewItem({ label: '', target: newItem.target })
      return null
    })
  }

  function toggleItem(item: VehicleCheckItem) {
    run(async () => {
      const { error } = await supabase.from('vehicle_check_items').update({ active: !item.active }).eq('id', item.id)
      if (error) return '項目を直せませんでした。もう一度お試しください。'
      logAction(supabase, 'edit', 'vehicle_check_items', item.id, `始業点検の項目を${item.active ? '外した' : '戻した'}：${item.label}`)
      return null
    })
  }

  function assignPhoto(photo: VehiclePhoto) {
    const value = assign[photo.id]
    if (!value) return
    run(async () => {
      const vehicleId = Number(value)
      const { error } = await supabase.from('vehicle_photos')
        .update(vehicleId > 0 ? { vehicle_id: vehicleId } : { note: '車両以外' }).eq('id', photo.id)
      if (error) return '車両を付けられませんでした。もう一度お試しください。'
      return null
    })
  }

  if (loading) return <p className="text-center py-10 text-gray-500">読み込み中...</p>

  const latestCheck = (vehicleId: number) => checks.find(c => c.vehicle_id === vehicleId) ?? null

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-bold">車両の点検</h1>
        <p className="text-xs text-gray-500 mt-1">
          {dateLabel(today)}　使う前に、車両・重機ごとに始業点検をしてください。押すと点検表と写真が開きます。
        </p>
      </div>

      {needsSetup && (
        <p className="text-sm text-amber-900 bg-amber-50 border border-amber-300 rounded-2xl p-4">{VEHICLE_SQL_MESSAGE}</p>
      )}
      {loadFailed && (
        <div className="text-sm text-amber-900 bg-amber-50 border border-amber-300 rounded-2xl p-4 flex flex-col gap-2">
          <p>{LOAD_FAILED_MESSAGE}</p>
          <button onClick={() => load()} className="self-start text-sm text-blue-600 border border-gray-200 bg-white rounded-lg px-3 py-2">もう一度読み込む</button>
        </div>
      )}
      {message && <p className="text-sm text-red-700">{message}</p>}

      <div className="flex flex-col gap-2">
        {vehicles.length === 0 && !loadFailed && <p className="text-gray-400 text-center py-6 text-sm">まだ車両がありません。マスタの「車両・重機」で登録してください。</p>}
        {vehicles.map(v => {
          const c = latestCheck(v.id)
          const bad = c ? badItems(c) : []
          return (
            <Link key={v.id} href={`/vehicles/${v.id}`}
              className={`bg-white rounded-2xl border p-3 flex items-center justify-between gap-2 ${c ? (bad.length ? 'border-red-300' : 'border-gray-100') : 'border-amber-300'}`}>
              <div className="min-w-0">
                <p className="font-bold truncate">{vehicleName(v)}</p>
                <p className="text-xs text-gray-500">
                  {v.kind ? KIND_LABEL[v.kind] : '種類が未設定'}
                  {c ? `　${timeLabel(c.created_at)} ${c.checked_by_name ?? ''}` : ''}
                </p>
              </div>
              <span className={`text-xs font-bold rounded-lg border px-2 py-1 whitespace-nowrap ${c
                ? (bad.length ? 'bg-red-50 border-red-300 text-red-700' : 'bg-emerald-50 border-transparent text-emerald-700')
                : 'bg-amber-50 border-amber-400 text-amber-900'}`}>
                {c ? (bad.length ? `異常 ${bad.length}件` : '点検済み ✓') : '点検まだ'}
              </span>
            </Link>
          )
        })}
      </div>

      {loosePhotos.length > 0 && (
        <section className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4">
          <h2 className="font-bold text-sm text-gray-700">車両が決まっていない写真（{loosePhotos.length}枚）</h2>
          <p className="text-xs text-gray-500 mt-1">LINE に送られて、まだどの車両か選ばれていない写真です。</p>
          <div className="flex flex-col gap-3 mt-3">
            {loosePhotos.map(p => (
              <div key={p.id} className="flex gap-3 items-start">
                <a href={p.photo_url} target="_blank" rel="noopener noreferrer" className="shrink-0">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={p.photo_url} alt="車両の写真" loading="lazy" className="w-20 h-20 object-cover rounded-lg border border-gray-100" />
                </a>
                <div className="flex-1 min-w-0 flex flex-col gap-2">
                  <p className="text-xs text-gray-500">{dateLabel(p.date)} {p.posted_by_name ?? ''}</p>
                  <select className="w-full border border-gray-200 rounded-lg px-3 py-2.5 text-base bg-white"
                    value={assign[p.id] ?? ''} onChange={e => setAssign(a => ({ ...a, [p.id]: e.target.value }))}>
                    <option value="">車両を選ぶ</option>
                    {vehicles.map(v => <option key={v.id} value={v.id}>{vehicleName(v)}</option>)}
                    <option value="0">車両以外の写真</option>
                  </select>
                  <button onClick={() => assignPhoto(p)} disabled={saving || !assign[p.id]}
                    className="bg-blue-600 text-white py-2.5 rounded-lg text-sm font-medium disabled:opacity-40">この車両に付ける</button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 読めなかったときに出すと、項目が無いと思って同じ項目を足してしまうので隠す */}
      {!loadFailed && (
      <section className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4">
        <button onClick={() => setShowItems(s => !s)} className="w-full flex justify-between items-center py-1">
          <span className="font-bold text-sm text-gray-700">点検の項目</span>
          <span className="text-xs text-gray-500">{showItems ? '▲ 閉じる' : '▼ 開く'}</span>
        </button>
        {showItems && (
          <div className="mt-3 flex flex-col gap-3">
            {!isOwner && <p className="text-xs text-gray-500">項目を足したり外したりできるのは社長だけです。</p>}
            {(['all', 'truck', 'machine'] as const).map(t => {
              const list = items.filter(i => i.target === t)
              if (list.length === 0) return null
              return (
                <div key={t}>
                  <p className="text-xs font-bold text-gray-500 mb-1">{TARGET_LABEL[t]}</p>
                  <ul className="flex flex-col gap-1">
                    {list.map(i => (
                      <li key={i.id} className="flex justify-between items-center gap-2 text-sm py-1.5 border-b border-gray-50">
                        <span className={i.active ? '' : 'text-gray-400 line-through'}>{i.label}</span>
                        {isOwner && (
                          <button onClick={() => toggleItem(i)} disabled={saving}
                            className="text-xs text-blue-600 border border-gray-200 rounded-lg px-3 py-1.5 shrink-0 disabled:opacity-40">
                            {i.active ? '外す' : '戻す'}
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )
            })}
            {isOwner && (
              <form onSubmit={addItem} className="flex flex-col gap-2 border-t border-gray-100 pt-3">
                <p className="text-xs font-bold text-gray-500">項目を足す</p>
                <input className="w-full border border-gray-200 rounded-lg px-3 py-2.5 text-base" placeholder="例：消火器を積んでいる"
                  value={newItem.label} onChange={e => setNewItem(n => ({ ...n, label: e.target.value }))} />
                <select className="w-full border border-gray-200 rounded-lg px-3 py-2.5 text-base bg-white"
                  value={newItem.target} onChange={e => setNewItem(n => ({ ...n, target: e.target.value as VehicleCheckItem['target'] }))}>
                  {(['all', 'truck', 'machine'] as const).map(t => <option key={t} value={t}>{TARGET_LABEL[t]}</option>)}
                </select>
                <button type="submit" disabled={saving || !newItem.label.trim()}
                  className="bg-blue-600 text-white py-2.5 rounded-lg text-sm font-medium disabled:opacity-40">足す</button>
              </form>
            )}
          </div>
        )}
      </section>
      )}
    </div>
  )
}
