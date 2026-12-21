'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { supabase, Vehicle, VehicleCheck, VehicleCheckItem, VehiclePhoto } from '@/lib/supabase'
import { jstToday, jstDateOffset } from '@/lib/date'
import { useDeviceUser, isWorker } from '@/lib/user'
import { logAction } from '@/lib/audit'
import { shrinkImage } from '@/lib/image'
import { VEHICLE_SQL_MESSAGE, KIND_LABEL, vehicleName, itemsFor, badItems, timeLabel, dateLabel } from '@/lib/vehicleCheck'
import { isMissingTable, LOAD_FAILED_MESSAGE } from '@/lib/grease'

// 1台の車両・重機の始業点検と写真（2026-12 社長の依頼）。
// ・上に今日の点検表。項目ごとに ○（よい）か ×（異常あり）を押す。全部押すまで記録できない。× があれば中身を書く
// ・写真を貼れる（LINE の車両管理グループに送った写真もここに並ぶ）
// ・下に、この車両の点検の記録（30日分）と写真
const HISTORY_DAYS = 30

export default function VehicleDetailPage() {
  const { id } = useParams()
  const vehicleId = Number(id)
  const user = useDeviceUser()
  const [vehicle, setVehicle] = useState<Vehicle | null>(null)
  const [items, setItems] = useState<VehicleCheckItem[]>([])
  const [checks, setChecks] = useState<VehicleCheck[]>([])
  const [photos, setPhotos] = useState<VehiclePhoto[]>([])
  const [needsSetup, setNeedsSetup] = useState(false)
  // 電波が弱いなどで読めなかったとき。「準備がまだ（SQLを実行して）」とは出さず、読み直せるようにする
  const [loadFailed, setLoadFailed] = useState(false)
  const [loading, setLoading] = useState(true)
  const [answers, setAnswers] = useState<Record<number, boolean>>({})
  const [note, setNote] = useState('')
  const [message, setMessage] = useState('')
  const [done, setDone] = useState('')
  const [saving, setSaving] = useState(false)
  const busy = useRef(false)
  const fileInput = useRef<HTMLInputElement>(null)

  // 読むだけの部分と、画面に入れる部分を分ける（画面を閉じた後に返ってきた分は捨てる）
  const fetchData = useCallback(async () => {
    const since = jstDateOffset(-HISTORY_DAYS)
    const [vr, it, ck, ph] = await Promise.all([
      supabase.from('vehicles').select('*').eq('id', vehicleId).maybeSingle(),
      supabase.from('vehicle_check_items').select('*').order('sort_order'),
      supabase.from('vehicle_checks').select('*').eq('vehicle_id', vehicleId).gte('date', since).order('created_at', { ascending: false }),
      supabase.from('vehicle_photos').select('*').eq('vehicle_id', vehicleId).order('created_at', { ascending: false }).limit(60),
    ])
    return { v: vr.data, vErr: vr.error, it, ck, ph }
  }, [vehicleId])

  const apply = useCallback(({ v, vErr, it, ck, ph }: Awaited<ReturnType<typeof fetchData>>) => {
    setVehicle((v as Vehicle | null) ?? null)
    // 表が無いときだけ「準備がまだ」。それ以外の失敗は読み込めなかったとして案内する
    const errors = [vErr, it.error, ck.error, ph.error]
    const missing = errors.some(e => isMissingTable(e))
    setNeedsSetup(missing)
    setLoadFailed(!missing && errors.some(e => !!e))
    setItems((it.data ?? []) as VehicleCheckItem[])
    setChecks((ck.data ?? []) as VehicleCheck[])
    setPhotos((ph.data ?? []) as VehiclePhoto[])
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
    if (busy.current) return false
    busy.current = true; setSaving(true); setMessage(''); setDone('')
    const err = await fn()
    busy.current = false; setSaving(false)
    if (err) { setMessage(err); return false }
    await load()
    return true
  }

  function setKind(kind: string) {
    run(async () => {
      const { error } = await supabase.from('vehicles').update({ kind: kind || null }).eq('id', vehicleId)
      if (error) return error.message.includes('kind') ? VEHICLE_SQL_MESSAGE : '種類を直せませんでした。もう一度お試しください。'
      logAction(supabase, 'edit', 'vehicles', vehicleId, `${vehicle?.name ?? ''} の種類を「${kind ? KIND_LABEL[kind as 'truck' | 'machine'] : '未設定'}」にした`)
      return null
    })
  }

  const list = vehicle ? itemsFor(vehicle, items) : []
  const answered = list.filter(i => i.id in answers).length
  const anyBad = list.some(i => answers[i.id] === false)

  async function saveCheck() {
    if (!vehicle || answered < list.length) return
    if (anyBad && !note.trim()) { setMessage('× の項目があります。どこがどうなっているかを書いてください。'); return }
    const results = list.map(i => ({ item_id: i.id, label: i.label, ok: answers[i.id] === true }))
    const ok = await run(async () => {
      // 押した時点の日付で入れる（前の晩から画面を開いたままでも、今日の分になるように）
      const { error } = await supabase.from('vehicle_checks').insert({
        vehicle_id: vehicleId, date: jstToday(), results, all_ok: !anyBad, note: note.trim() || null,
        checked_by_id: isWorker(user) ? user.id : null, checked_by_name: user?.name ?? null,
      })
      if (error) return error.message.includes('vehicle_checks') ? VEHICLE_SQL_MESSAGE : '記録できませんでした。入力はそのまま残してあります。電波のよい所で、もう一度押してください。'
      logAction(supabase, 'create', 'vehicle_checks', null, `${vehicleName(vehicle)} の始業点検：${anyBad ? `異常あり（${results.filter(r => !r.ok).map(r => r.label).join('・')}）` : '異常なし'}`)
      return null
    })
    // 記録できたときだけ入力を消す（失敗したら残す）
    if (ok) {
      setAnswers({}); setNote('')
      setDone(anyBad ? '記録しました。異常のある所は、使う前に責任者へ報告してください。' : '記録しました。異常なしです。')
    }
  }

  async function uploadPhoto(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    await run(async () => {
      const blob = await shrinkImage(file)
      const date = jstToday()
      const path = `vehicles/${date}/app-${vehicleId}-${Date.now()}.jpg`
      const up = await supabase.storage.from('project-files').upload(path, blob, { contentType: blob.type || 'image/jpeg', upsert: false })
      if (up.error) return '写真を送れませんでした。電波のよい所で、もう一度貼ってください。'
      const { data: urlData } = supabase.storage.from('project-files').getPublicUrl(path)
      const { error } = await supabase.from('vehicle_photos').insert({
        vehicle_id: vehicleId, date, photo_url: urlData.publicUrl, photo_path: path,
        posted_by_id: isWorker(user) ? user.id : null, posted_by_name: user?.name ?? null,
      })
      if (error) {
        await supabase.storage.from('project-files').remove([path])
        return error.message.includes('vehicle_photos') ? VEHICLE_SQL_MESSAGE : '写真を記録できませんでした。もう一度貼ってください。'
      }
      return null
    })
    if (fileInput.current) fileInput.current.value = ''
  }

  if (loading) return <p className="text-center py-10 text-gray-500">読み込み中...</p>
  if (!vehicle) return (
    <div>
      <Link href="/vehicles" className="text-blue-600 text-sm py-1">← 車両の点検</Link>
      {loadFailed ? (
        <div className="text-sm text-amber-900 bg-amber-50 border border-amber-300 rounded-2xl p-4 mt-3 flex flex-col gap-2">
          <p>{LOAD_FAILED_MESSAGE}</p>
          <button onClick={() => load()} className="self-start text-sm text-blue-600 border border-gray-200 bg-white rounded-lg px-3 py-2">もう一度読み込む</button>
        </div>
      ) : (
        <p className="text-gray-500 text-center py-10 text-sm">この車両は見つかりませんでした。</p>
      )}
    </div>
  )

  const today = jstToday()
  const todayChecks = checks.filter(c => c.date === today)

  return (
    <div className="flex flex-col gap-4">
      <div>
        <Link href="/vehicles" className="text-blue-600 text-sm py-1">← 車両の点検</Link>
        <h1 className="text-xl font-bold mt-2">{vehicleName(vehicle)}</h1>
        <label className="flex items-center gap-2 mt-2 text-sm text-gray-600">
          種類
          <select className="border border-gray-200 rounded-lg px-3 py-2 text-base bg-white" value={vehicle.kind ?? ''} disabled={saving}
            onChange={e => setKind(e.target.value)}>
            <option value="">未設定（全部の項目を出す）</option>
            <option value="truck">トラック</option>
            <option value="machine">重機</option>
          </select>
        </label>
      </div>

      {needsSetup && <p className="text-sm text-amber-900 bg-amber-50 border border-amber-300 rounded-2xl p-4">{VEHICLE_SQL_MESSAGE}</p>}
      {/* 読めなかったときは、項目や写真が無いように見えて紛らわしいので、下の点検表・写真の代わりに読み直しを出す */}
      {loadFailed && (
        <div className="text-sm text-amber-900 bg-amber-50 border border-amber-300 rounded-2xl p-4 flex flex-col gap-2">
          <p>{LOAD_FAILED_MESSAGE}</p>
          <button onClick={() => load()} className="self-start text-sm text-blue-600 border border-gray-200 bg-white rounded-lg px-3 py-2">もう一度読み込む</button>
        </div>
      )}

      {todayChecks.length > 0 && (
        <section className={`rounded-2xl p-4 border ${todayChecks.some(c => !c.all_ok) ? 'bg-red-50 border-red-200' : 'bg-emerald-50 border-emerald-200'}`}>
          <p className={`font-bold ${todayChecks.some(c => !c.all_ok) ? 'text-red-800' : 'text-emerald-800'}`}>今日の始業点検 ✓</p>
          {todayChecks.map(c => (
            <p key={c.id} className="text-sm mt-1">
              {timeLabel(c.created_at)} {c.checked_by_name ?? ''}　{c.all_ok ? '異常なし' : `異常あり：${badItems(c).map(r => r.label).join('・')}`}
              {c.note ? `（${c.note}）` : ''}
            </p>
          ))}
        </section>
      )}

      {!needsSetup && !loadFailed && (
        <section className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4 flex flex-col gap-3">
          <div className="flex justify-between items-center">
            <h2 className="font-bold text-sm text-gray-700">{todayChecks.length ? 'もう一度点検する' : '今日の始業点検'}</h2>
            <button type="button" onClick={() => setAnswers(Object.fromEntries(list.map(i => [i.id, true])))}
              className="text-xs text-blue-600 border border-gray-200 rounded-lg px-3 py-2">全部 ○ にする</button>
          </div>
          {list.length === 0 && <p className="text-sm text-gray-500">点検の項目がありません。「車両の点検」の画面の下で項目を足してください。</p>}
          <ul className="flex flex-col">
            {list.map(i => (
              <li key={i.id} className="flex items-center justify-between gap-2 py-2 border-b border-gray-50">
                <span className="text-base">{i.label}</span>
                <span className="flex gap-1.5 shrink-0">
                  <button type="button" aria-pressed={answers[i.id] === true} onClick={() => setAnswers(a => ({ ...a, [i.id]: true }))}
                    className={`w-12 h-11 rounded-lg border text-lg font-bold ${answers[i.id] === true ? 'bg-emerald-600 border-emerald-600 text-white' : 'border-gray-300 text-gray-500'}`}>○</button>
                  <button type="button" aria-pressed={answers[i.id] === false} onClick={() => setAnswers(a => ({ ...a, [i.id]: false }))}
                    className={`w-12 h-11 rounded-lg border text-lg font-bold ${answers[i.id] === false ? 'bg-red-600 border-red-600 text-white' : 'border-gray-300 text-gray-500'}`}>×</button>
                </span>
              </li>
            ))}
          </ul>
          {anyBad && (
            <textarea className="w-full border border-red-300 rounded-lg px-3 py-2 text-base" rows={3}
              placeholder="× の所がどうなっているか（例：作動油が少ない。足しておいた）" value={note} onChange={e => setNote(e.target.value)} />
          )}
          {!anyBad && list.length > 0 && (
            <input className="w-full border border-gray-200 rounded-lg px-3 py-2.5 text-base" placeholder="気づいたこと（あれば）"
              value={note} onChange={e => setNote(e.target.value)} />
          )}
          {message && <p className="text-sm text-red-700">{message}</p>}
          {done && <p className="text-sm text-emerald-700 font-bold">{done}</p>}
          <button type="button" onClick={saveCheck} disabled={saving || list.length === 0 || answered < list.length}
            className="bg-blue-600 text-white min-h-12 py-3 rounded-xl font-bold text-base disabled:opacity-40">
            {saving ? '記録中...' : answered < list.length ? `あと ${list.length - answered} 項目` : anyBad ? '異常ありで記録する' : '異常なしで記録する'}
          </button>
        </section>
      )}

      {!needsSetup && !loadFailed && (
        <section className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4">
          <div className="flex justify-between items-center gap-2">
            <h2 className="font-bold text-sm text-gray-700">写真（{photos.length}枚）</h2>
            <label className={`text-sm text-white bg-blue-600 rounded-lg px-4 py-2.5 font-medium ${saving ? 'opacity-40' : ''}`}>
              写真を貼る
              <input ref={fileInput} type="file" accept="image/*" className="hidden" disabled={saving} onChange={uploadPhoto} />
            </label>
          </div>
          <p className="text-xs text-gray-500 mt-1">車両管理の LINE グループに送った写真も、車両を選ぶとここに並びます。</p>
          {photos.length === 0 && <p className="text-sm text-gray-400 py-4 text-center">まだ写真がありません。</p>}
          <div className="grid grid-cols-3 gap-2 mt-3">
            {photos.map(p => (
              <a key={p.id} href={p.photo_url} target="_blank" rel="noopener noreferrer" className="block">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={p.photo_url} alt={`${dateLabel(p.date)}の写真`} loading="lazy" className="w-full aspect-square object-cover rounded-lg border border-gray-100" />
                <span className="block text-[11px] text-gray-500 mt-0.5 truncate">{dateLabel(p.date)} {p.posted_by_name ?? ''}</span>
              </a>
            ))}
          </div>
        </section>
      )}

      {checks.filter(c => c.date !== today).length > 0 && (
        <section className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4">
          <h2 className="font-bold text-sm text-gray-700">点検の記録（{HISTORY_DAYS}日分）</h2>
          <ul className="flex flex-col mt-2">
            {checks.filter(c => c.date !== today).map(c => (
              <li key={c.id} className="text-sm py-2 border-b border-gray-50">
                <span className="text-gray-500">{dateLabel(c.date)} {timeLabel(c.created_at)} {c.checked_by_name ?? ''}</span>
                <span className={`ml-2 font-bold ${c.all_ok ? 'text-emerald-700' : 'text-red-700'}`}>
                  {c.all_ok ? '異常なし' : `異常あり：${badItems(c).map(r => r.label).join('・')}`}
                </span>
                {c.note && <span className="block text-gray-600 text-xs mt-0.5">{c.note}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
