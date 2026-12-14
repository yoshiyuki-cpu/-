import type { SupabaseClient } from '@supabase/supabase-js'
import type { LineMessage } from '@/lib/manifestLine'
import { jstToday } from '@/lib/date'
import { saveGreaseCheck, greaseLabel } from '@/lib/grease'
import { siteShortName } from '@/lib/siteOff'
import type { SiteStatus } from '@/lib/siteStatus'

// 車両管理の LINE グループ（名前に「車両」が入ったグループ。2026-12 社長の依頼）。
// ・毎朝7:50に「朝一の重機グリス」を現場ごとのボタンで聞く（morning-reminder から1通だけ push）。
//   「入れた」「重機なし」を押すと、その現場の今日のグリスの確認が済む（lib/grease.ts。アプリの画面と同じ扱い）
// ・同じ1通の下に、始業点検の点検表（アプリの /vehicles）を開くボタンを付ける
// ・グループに送られた写真は、届いた時点で写真置き場に保存し、どの車両・重機かをボタンで聞いて車両に付ける
//   （何枚かまとめて送られたら、最後の1枚のときに1回だけ聞く）
// 返事はすべて reply（通数を使わない）。push は朝の1通だけ。
// グループへの push は、グループの人数分の通数に数えられる（LINE の決まり）ので、朝の1通にまとめている。

export const VEHICLE_GROUP_PATTERN = /車両/
const APP_URL = process.env.APP_URL || 'https://koji-daichou-zeta.vercel.app'
const LINE_API = process.env.LINE_API_BASE || 'https://api.line.me'
const LINE_DATA_API = process.env.LINE_DATA_API_BASE || 'https://api-data.line.me'
const BUCKET = 'project-files'
// 1通の Flex に並べる現場の数。多い日は2通目（同じメッセージ内の次の吹き出し）に分ける
const SITES_PER_BUBBLE = 8

type FlexComponent = Record<string, unknown>
type VehicleRow = { id: number; name: string; category: string; kind?: string | null }
const text = (t: string, quickReply?: LineMessage): LineMessage => (quickReply ? { type: 'text', text: t, quickReply } : { type: 'text', text: t })
const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s)
const postbackItem = (label: string, data: string, displayText: string) => ({ type: 'action', action: { type: 'postback', label: cut(label, 20), data, displayText: displayText.slice(0, 300) } })
const fmt = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8))}`
const timeNow = () => new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', hour: 'numeric', minute: '2-digit' }).format(new Date())

export function vehicleLabel(v: VehicleRow) {
  return `${v.name}（${v.category === 'owned' ? '自社' : 'リース'}）`
}

// ---- 朝の1通（グリス＋始業点検） ----

function siteBox(s: { id: number; name: string }, date: string): FlexComponent {
  const btn = (label: string, uses: 0 | 1, style: 'primary' | 'secondary'): FlexComponent => ({
    type: 'button', style, height: 'sm', color: style === 'primary' ? '#F59E0B' : undefined,
    action: { type: 'postback', label, data: `action=grease&project_id=${s.id}&date=${date}&uses=${uses}`, displayText: `${siteShortName(s.name)}：${uses ? 'グリスを入れた' : '今日は重機を使わない'}` },
  })
  return {
    type: 'box', layout: 'vertical', spacing: 'xs', margin: 'md',
    contents: [
      { type: 'text', text: cut(s.name, 40), weight: 'bold', size: 'sm', wrap: true },
      { type: 'box', layout: 'horizontal', spacing: 'sm', contents: [btn('グリスを入れた', 1, 'primary'), btn('重機なし', 0, 'secondary')] },
    ],
  }
}

// sites：今日動く現場（休工・ごみ箱・完了を除いたもの）
export function buildMorningVehicleMessage(sites: { id: number; name: string }[], date: string): LineMessage {
  const chunks: { id: number; name: string }[][] = []
  for (let i = 0; i < sites.length; i += SITES_PER_BUBBLE) chunks.push(sites.slice(i, i + SITES_PER_BUBBLE))
  if (chunks.length === 0) chunks.push([])
  const bubbles = chunks.slice(0, 10).map((chunk, i) => ({
    type: 'bubble',
    body: {
      type: 'box', layout: 'vertical', spacing: 'sm',
      contents: [
        { type: 'text', text: `朝一の重機グリス（${fmt(date)}）${chunks.length > 1 ? ` ${i + 1}/${chunks.length}` : ''}`, weight: 'bold', size: 'md', wrap: true },
        ...(i === 0 ? [{ type: 'text', text: '重機を使う現場は、重機の手入れをしてグリスを入れてから作業を始めてください。済んだら現場のボタンを押してください。押すまで、その現場の人工・処分代はアプリに入れられません。', size: 'xs', color: '#555555', wrap: true }] : []),
        ...(chunk.length ? chunk.map(s => siteBox(s, date)) : [{ type: 'text', text: '今日動く現場はありません。', size: 'sm', color: '#888888' }]),
      ],
    },
    ...(i === chunks.length - 1 || i === 9 ? {
      footer: {
        type: 'box', layout: 'vertical', spacing: 'sm',
        contents: [
          { type: 'text', text: '車両・重機の始業点検も、使う前に点検表に入れてください。', size: 'xs', color: '#555555', wrap: true },
          { type: 'button', style: 'link', height: 'sm', action: { type: 'uri', label: '始業点検の点検表を開く', uri: `${APP_URL}/vehicles` } },
        ],
      },
    } : {}),
  }))
  return {
    type: 'flex',
    altText: `朝一の重機グリス（${fmt(date)}）：重機を使う現場はグリスを入れてから始めてください`,
    contents: bubbles.length === 1 ? bubbles[0] : { type: 'carousel', contents: bubbles },
  }
}

// 車両管理のグループ（app_settings の line_group_mode:<groupId> = vehicle）
export async function loadVehicleGroupIds(supabase: SupabaseClient): Promise<string[]> {
  const { data, error } = await supabase.from('app_settings').select('key, value').like('key', 'line_group_mode:%')
  if (error) return []
  return (data ?? []).filter((r: { value: string | null }) => r.value === 'vehicle').map((r: { key: string }) => r.key.slice('line_group_mode:'.length))
}

export function morningSites(statuses: SiteStatus[]) {
  return statuses.filter(s => !s.off).map(s => ({ id: s.id, name: s.name }))
}

// ---- 送った人の名前 ----

async function whoPosted(supabase: SupabaseClient, groupId: string, userId: string | null): Promise<{ id: number | null; name: string | null }> {
  if (!userId) return { id: null, name: null }
  const { data: w } = await supabase.from('workers').select('id, name').eq('line_user_id', userId).maybeSingle()
  if (w) return { id: w.id, name: w.name }
  // 連携していない人は、LINE の表示名を残す
  const token = process.env.LINE_CHANNEL_ACCESS_TOKEN
  if (!token) return { id: null, name: null }
  try {
    const res = await fetch(`${LINE_API}/v2/bot/group/${encodeURIComponent(groupId)}/member/${encodeURIComponent(userId)}`, { headers: { Authorization: `Bearer ${token}` } })
    if (!res.ok) return { id: null, name: null }
    const p = (await res.json()) as { displayName?: string }
    return { id: null, name: p.displayName ? `${p.displayName}（LINE）` : null }
  } catch { return { id: null, name: null } }
}

// ---- 写真 ----

async function downloadImage(messageId: string): Promise<{ buf: Buffer; type: string } | null> {
  const token = process.env.LINE_CHANNEL_ACCESS_TOKEN
  if (!token) return null
  const res = await fetch(`${LINE_DATA_API}/v2/bot/message/${encodeURIComponent(messageId)}/content`, { headers: { Authorization: `Bearer ${token}` } })
  if (!res.ok) { console.error('vehicle photo download failed:', res.status); return null }
  const buf = Buffer.from(await res.arrayBuffer())
  if (buf.length > 15 * 1024 * 1024) return null
  return { buf, type: res.headers.get('content-type') ?? 'image/jpeg' }
}

async function vehicleQuickReply(supabase: SupabaseClient, key: string, count: number): Promise<LineMessage> {
  const { data } = await supabase.from('vehicles').select('*').order('name')
  // 自社の車両を先に。ボタンは13個までなので、12台＋「車両以外」
  const list = ((data ?? []) as VehicleRow[]).sort((a, b) => Number(b.category === 'owned') - Number(a.category === 'owned'))
  const shown = list.slice(0, 12)
  const more = list.length > shown.length ? '\n（ボタンに無い車両は、アプリの「車両の点検」から付けられます）' : ''
  return text(`車両の写真を${count > 1 ? `${count}枚` : ''}保存しました。どの車両・重機の写真ですか？${more}`, {
    items: [
      ...shown.map(v => postbackItem(vehicleLabel(v), `action=vphoto&${key}&vehicle_id=${v.id}`, `${vehicleLabel(v)} です`)),
      postbackItem('車両以外', `action=vphoto&${key}&vehicle_id=0`, '車両以外の写真です'),
    ],
  })
}

export async function handleVehiclePhoto(
  supabase: SupabaseClient,
  input: { messageId: string; groupId: string; userId: string | null; imageSet: { id?: string; index?: number; total?: number } | null; today: string },
): Promise<LineMessage[] | null> {
  // LINE が同じ写真を送り直してきたときは、もう入っているので何もしない
  const { data: dup, error: dupErr } = await supabase.from('vehicle_photos').select('id').eq('line_message_id', input.messageId).maybeSingle()
  if (dupErr) {
    console.error('vehicle photo check failed:', dupErr.message)
    return dupErr.message.includes('vehicle_photos')
      ? [text('車両の写真を保存する準備がまだです（Supabase で supabase-schema-grease-vehicles.sql を実行してください）。')]
      : null
  }
  if (dup) return null

  const image = await downloadImage(input.messageId)
  if (!image) return [text('写真を受け取りましたが、保存できませんでした。もう一度送るか、アプリの「車両の点検」から貼ってください。')]
  const ext = /png/.test(image.type) ? 'png' : 'jpg'
  const path = `vehicles/${input.today}/${input.messageId}.${ext}`
  const up = await supabase.storage.from(BUCKET).upload(path, image.buf, { contentType: image.type, upsert: true })
  if (up.error) {
    console.error('vehicle photo upload failed:', up.error.message)
    return [text('写真を受け取りましたが、写真置き場に入れられませんでした。もう一度送ってください。')]
  }
  const { data: urlData } = supabase.storage.from(BUCKET).getPublicUrl(path)
  const who = await whoPosted(supabase, input.groupId, input.userId)
  const setId = input.imageSet?.id ?? null
  // まとめて送った写真が順番どおりに届かず、車両を選んだ後に届いた分は、同じまとまりの車両に付ける
  let setVehicleId: number | null = null
  if (setId) {
    const { data: sib } = await supabase.from('vehicle_photos').select('vehicle_id').eq('image_set_id', setId).not('vehicle_id', 'is', null).limit(1)
    setVehicleId = (sib?.[0] as { vehicle_id: number | null } | undefined)?.vehicle_id ?? null
  }
  const { data: saved, error } = await supabase.from('vehicle_photos').insert({
    vehicle_id: setVehicleId, date: input.today, photo_url: urlData.publicUrl, photo_path: path,
    posted_by_id: who.id, posted_by_name: who.name, line_group_id: input.groupId, line_user_id: input.userId,
    line_message_id: input.messageId, image_set_id: setId,
  }).select('id').single()
  if (error || !saved) {
    // 同じ写真が同時に2回届いた（再送）ときの重複は黙って終わる
    if (error?.code === '23505') return null
    console.error('vehicle photo save failed:', error?.message)
    return [text('写真を受け取りましたが、記録できませんでした。もう一度送ってください。')]
  }
  if (setVehicleId) return null
  // まとめて送られた写真は、最後の1枚のときに1回だけ聞く
  if (setId && input.imageSet?.total && input.imageSet.index && input.imageSet.index < input.imageSet.total) return null
  const key = setId ? `set=${encodeURIComponent(setId)}` : `photo=${saved.id}`
  return [await vehicleQuickReply(supabase, key, setId ? input.imageSet?.total ?? 1 : 1)]
}

// ---- ボタン ----

async function isVehicleGroup(supabase: SupabaseClient, groupId: string | null) {
  if (!groupId) return false
  const { data } = await supabase.from('app_settings').select('value').eq('key', `line_group_mode:${groupId}`).maybeSingle()
  return data?.value === 'vehicle'
}

// 今日のグリスがまだの現場（休工を除く）
async function greaseRemaining(supabase: SupabaseClient, date: string): Promise<string[]> {
  const [{ data: pj }, { data: gc }, { data: off }] = await Promise.all([
    supabase.from('projects').select('*').order('name'),
    supabase.from('grease_checks').select('project_id').eq('date', date),
    supabase.from('app_settings').select('key').like('key', `site_off:%:${date}`),
  ])
  const done = new Set((gc ?? []).map((r: { project_id: number }) => r.project_id))
  const offIds = new Set((off ?? []).map((r: { key: string }) => Number(r.key.split(':')[1])))
  return (pj ?? [])
    .filter((p: { id: number; status?: string; deleted_at?: string | null }) => p.status === 'active' && !p.deleted_at && !offIds.has(p.id) && !done.has(p.id))
    .map((p: { name: string }) => siteShortName(p.name))
}

export async function handleVehiclePostback(
  supabase: SupabaseClient, params: URLSearchParams, groupId: string | null, userId: string | null,
): Promise<LineMessage[] | null> {
  const action = params.get('action')
  if (action !== 'grease' && action !== 'vphoto') return null
  // 車両管理のグループのボタンだけ受け付ける
  if (!groupId || !await isVehicleGroup(supabase, groupId)) return null

  if (action === 'grease') {
    const projectId = Number(params.get('project_id'))
    const date = params.get('date') ?? ''
    const uses = params.get('uses') === '1'
    const today = jstToday()
    if (date !== today) return [text(`${fmt(date)}のボタンです。今日（${fmt(today)}）の分は、今朝届いたボタンかアプリから入れてください。`)]
    const { data: p } = await supabase.from('projects').select('id, name, status').eq('id', projectId).maybeSingle()
    if (!p || p.status !== 'active') return [text('この現場は見つかりませんでした。アプリから入れてください。')]
    const who = await whoPosted(supabase, groupId, userId)
    const err = await saveGreaseCheck(supabase, { projectId, date, usesMachine: uses, byId: who.id, byName: who.name, via: 'line' })
    if (err) return [text(err)]
    // 操作の記録（失敗しても返事は返す）
    await supabase.from('audit_log').insert({ actor_id: who.id, actor_name: who.name ?? 'LINE', action: 'create', target_table: 'grease_checks', target_id: null, summary: `${p.name} の朝一の重機グリス：${greaseLabel(uses)}（LINE）` })
    const left = await greaseRemaining(supabase, today)
    return [text(`${siteShortName(p.name)}：${greaseLabel(uses)}（${who.name ?? ''} ${timeNow()}）\n${left.length ? `まだの現場：${left.join('、')}` : '今日の現場はすべて済みました。'}`)]
  }

  // 写真の車両を付ける
  const vehicleId = Number(params.get('vehicle_id'))
  const set = params.get('set')
  const photo = Number(params.get('photo'))
  let q = supabase.from('vehicle_photos').update({ vehicle_id: vehicleId > 0 ? vehicleId : null, note: vehicleId > 0 ? null : '車両以外' })
    .eq('line_group_id', groupId)
  q = set ? q.eq('image_set_id', set) : q.eq('id', photo)
  const { data: updated, error } = await q.select('id')
  if (error) { console.error('vehicle photo assign failed:', error.message); return [text('車両を付けられませんでした。アプリの「車両の点検」から付けてください。')] }
  const n = (updated ?? []).length
  if (n === 0) return [text('この写真は見つかりませんでした。')]
  if (vehicleId <= 0) return [text(`車両以外の写真として残しました（${n}枚）。`)]
  const { data: v } = await supabase.from('vehicles').select('*').eq('id', vehicleId).maybeSingle()
  return [text(`${v ? vehicleLabel(v as VehicleRow) : '車両'}の写真として保存しました（${n}枚）。\nアプリの「車両の点検」で見られます。${APP_URL}/vehicles/${vehicleId}`)]
}
