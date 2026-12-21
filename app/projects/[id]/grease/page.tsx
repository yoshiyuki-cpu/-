'use client'
import { useEffect, useRef, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { jstToday } from '@/lib/date'
import { useDeviceUser, isWorker } from '@/lib/user'
import { logAction } from '@/lib/audit'
import { loadGreaseCheck, saveGreaseCheck, greaseLabel, GreaseCheck, LOAD_FAILED_MESSAGE } from '@/lib/grease'

// 朝一の重機グリス（lib/grease.ts）。KY活動・議事録・道具の確認と同じく、済むまでこの現場の人工・処分代は入力できない。
// 重機を使う日は「グリスを入れた」、使わない日は「今日は重機を使わない」を押す。押し直すと上書きになる。
export default function GreasePage() {
  const { id } = useParams()
  const projectId = Number(id)
  const router = useRouter()
  const user = useDeviceUser()
  const [projectName, setProjectName] = useState('')
  const [check, setCheck] = useState<GreaseCheck | null>(null)
  const [missingTable, setMissingTable] = useState(false)
  // 電波が弱いなどで読めなかったとき。「準備がまだ」とは出さず、ボタンも隠さない（押せば上書きで記録できる）
  const [loadFailed, setLoadFailed] = useState(false)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [changing, setChanging] = useState(false)
  // 二度押しで2回送らないよう、押した瞬間に止める（画面の再描画を待たない）
  const sending = useRef(false)

  async function load() {
    const [{ data: p }, g] = await Promise.all([
      supabase.from('projects').select('id, name').eq('id', projectId).maybeSingle(),
      loadGreaseCheck(supabase, projectId, jstToday()),
    ])
    setProjectName((p as { name?: string } | null)?.name ?? '')
    setCheck(g.check)
    setMissingTable(g.missingTable)
    setLoadFailed(g.loadFailed)
    setLoading(false)
  }

  useEffect(() => {
    let cancelled = false
    Promise.all([
      supabase.from('projects').select('id, name').eq('id', projectId).maybeSingle(),
      loadGreaseCheck(supabase, projectId, jstToday()),
    ]).then(([{ data: p }, g]) => {
      if (cancelled) return
      setProjectName((p as { name?: string } | null)?.name ?? '')
      setCheck(g.check)
      setMissingTable(g.missingTable)
      setLoadFailed(g.loadFailed)
      setLoading(false)
    })
    return () => { cancelled = true }
  }, [projectId])

  async function answer(usesMachine: boolean) {
    if (sending.current) return
    sending.current = true
    setBusy(true); setMessage('')
    // 押した時点の日付で入れる（前の晩から画面を開いたままでも、今日の分になるように）
    const date = jstToday()
    const err = await saveGreaseCheck(supabase, {
      projectId, date, usesMachine,
      byId: isWorker(user) ? user.id : null, byName: user?.name ?? null, via: 'app',
    })
    sending.current = false
    setBusy(false)
    if (err) { setMessage(err); return }
    logAction(supabase, 'create', 'grease_checks', null, `${projectName} の朝一の重機グリス：${greaseLabel(usesMachine)}`)
    setChanging(false)
    await load()
  }

  if (loading) return <p className="text-center py-10 text-gray-500">読み込み中...</p>

  const time = check?.created_at && !isNaN(new Date(check.created_at).getTime())
    ? new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', hour: 'numeric', minute: '2-digit' }).format(new Date(check.created_at))
    : '今日'
  const showButtons = !check || changing

  return (
    <div className="flex flex-col gap-4">
      <div>
        <button onClick={() => router.back()} className="text-blue-600 text-sm mb-3 py-1">← 戻る</button>
        <h1 className="text-xl font-bold">重機のグリス</h1>
        {projectName && <p className="text-sm text-gray-500">{projectName}</p>}
      </div>

      <section className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4">
        <p className="text-sm font-bold text-gray-700">朝一の重機グリス</p>
        <p className="text-sm text-gray-700 mt-1 leading-relaxed">
          作業を始める前に、重機の手入れをしっかりして、グリスを入れます。重機を使う日は毎日です。
        </p>
        <p className="text-xs text-gray-500 mt-2">
          重機を使わない日は「今日は重機を使わない」を押してください。どちらかが済むまで、この現場の人工・処分代は入力できません。
          車両管理の LINE グループのボタンからも入れられます。
        </p>
      </section>

      {missingTable ? (
        <p className="text-sm text-amber-900 bg-amber-50 border border-amber-300 rounded-2xl p-4">
          グリスの確認の準備がまだです。Supabaseで supabase-schema-grease-vehicles.sql を実行してください。
        </p>
      ) : (
        <>
          {loadFailed && (
            <div className="text-sm text-amber-900 bg-amber-50 border border-amber-300 rounded-2xl p-4 flex flex-col gap-2">
              <p>{LOAD_FAILED_MESSAGE}</p>
              <button onClick={() => load()} className="self-start text-sm text-blue-600 border border-gray-200 bg-white rounded-lg px-3 py-2">もう一度読み込む</button>
            </div>
          )}
          {check && (
            <section className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4">
              <p className="font-bold text-emerald-800">今朝のグリス ✓　{greaseLabel(check.uses_machine)}</p>
              <p className="text-sm text-emerald-800 mt-1">
                {time}{check.checked_by_name ? `　${check.checked_by_name}` : ''}{check.via === 'line' ? '（LINE）' : ''}
              </p>
              {!changing && (
                <button onClick={() => setChanging(true)} className="text-xs text-blue-600 underline mt-2 py-1">選び直す</button>
              )}
            </section>
          )}

          {showButtons && (
            <section className={`rounded-2xl p-4 flex flex-col gap-3 ${check ? 'bg-white border border-gray-100' : 'bg-amber-50 border border-amber-300'}`}>
              {!check && !loadFailed && <p className="font-bold text-amber-900">今朝のグリスがまだです</p>}
              <button onClick={() => answer(true)} disabled={busy}
                className="bg-amber-400 text-gray-900 min-h-12 py-3 rounded-xl font-bold text-base disabled:opacity-50">
                {busy ? '記録中...' : 'グリスを入れた'}
              </button>
              <button onClick={() => answer(false)} disabled={busy}
                className="bg-white text-gray-700 border border-gray-300 min-h-12 py-3 rounded-xl font-bold text-base disabled:opacity-50">
                今日は重機を使わない
              </button>
              {check && (
                <button onClick={() => setChanging(false)} className="text-xs text-gray-500 underline self-start py-1">やめる</button>
              )}
            </section>
          )}
          {message && <p className="text-sm text-red-700">{message}</p>}
        </>
      )}
    </div>
  )
}
