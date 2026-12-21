import nodemailer from 'nodemailer'
import webpush from 'web-push'
import { SupabaseClient } from '@supabase/supabase-js'
import { sendSlack } from '@/lib/slack'
import { loadOffIds } from '@/lib/siteOff'

const APP_URL = process.env.APP_URL || 'https://koji-daichou-zeta.vercel.app'

let vapidConfigured = false
function ensureVapid() {
  if (vapidConfigured) return
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY
  const privateKey = process.env.VAPID_PRIVATE_KEY
  if (!publicKey || !privateKey) return
  webpush.setVapidDetails('mailto:info@ryoshin-app.local', publicKey, privateKey)
  vapidConfigured = true
}

let transporter: nodemailer.Transporter | null = null
function getTransporter() {
  if (transporter) return transporter
  const user = process.env.GMAIL_USER
  const pass = process.env.GMAIL_APP_PASSWORD
  if (!user || !pass) return null
  transporter = nodemailer.createTransport({ service: 'gmail', auth: { user, pass } })
  return transporter
}

// 日本時間で日曜日かどうか（サーバーはUTCで動くため、JSTの曜日をタイムゾーン変換で判定する）
export function isJstSunday(now = new Date()) {
  const jstWeekday = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Tokyo', weekday: 'short' }).format(now)
  return jstWeekday === 'Sun'
}

export type ForemanTarget = {
  worker_id: number
  name: string
  email: string | null
  line_user_id: string | null
  projects: { id: number; name: string }[]
}

// is_foreman=trueの作業員を、担当現場（アクティブのみ）と一緒に取得する
// offDate を渡すと、その日に休工の印がある現場を除く（担当の現場が全部休工の職長には送らない）
// ごみ箱に入れた現場（deleted_at あり。status は active のまま）も除く。deleted_at は列が無い環境もあるので * で取って JS で見る
export async function fetchForemanTargets(supabase: SupabaseClient, offDate?: string): Promise<ForemanTarget[]> {
  const { data: foremen } = await supabase.from('workers').select('id, name, email, line_user_id').eq('is_foreman', true)
  if (!foremen || foremen.length === 0) return []

  const [{ data: links }, offIds] = await Promise.all([
    supabase
      .from('foreman_projects')
      .select('worker_id, projects(*)')
      .in('worker_id', foremen.map(f => f.id)),
    offDate ? loadOffIds(supabase, offDate) : Promise.resolve(new Set<number>()),
  ])

  return foremen.map(f => ({
    worker_id: f.id,
    name: f.name,
    email: f.email,
    line_user_id: f.line_user_id,
    projects: (links ?? [])
      .filter((l: any) => l.worker_id === f.id && l.projects?.status === 'active' && !l.projects.deleted_at && !offIds.has(l.projects.id))
      .map((l: any) => ({ id: l.projects.id, name: l.projects.name })),
  })).filter(f => f.projects.length > 0)
}

export type PrTarget = {
  worker_id: number
  name: string
  email: string | null
  line_user_id: string | null
  google_ads: boolean
  x_pr: boolean
}

// 広報担当（Google広告・X）の作業員を取得する。職長と違い担当現場の割り当ては不要。
export async function fetchPrTargets(supabase: SupabaseClient): Promise<PrTarget[]> {
  const { data } = await supabase
    .from('workers')
    .select('id, name, email, line_user_id, is_google_ads, is_x_pr')
    .or('is_google_ads.eq.true,is_x_pr.eq.true')

  return (data ?? []).map(w => ({
    worker_id: w.id,
    name: w.name,
    email: w.email,
    line_user_id: w.line_user_id,
    google_ads: w.is_google_ads,
    x_pr: w.is_x_pr,
  }))
}

// Xの投稿ネタ。毎日同じ一覧を送ると読み飛ばされるので、日替わりで today's ネタを1つ先頭に出す。
const X_POST_IDEAS = [
  '現場の進捗（例：◯◯町の解体、本日で上屋解体が完了しました）',
  'ビフォーアフター（完工した現場の写真を並べる）',
  '重機・道具の紹介（どんな現場で使うかを一言添える）',
  '安全活動の様子（朝礼・KY活動の写真）',
  '解体の豆知識（費用が上がる家の特徴、アスベスト調査の義務など）',
  '地域の話題（空き家問題、補助金制度、台風後の対応）',
]

// 担当している媒体に応じた依頼文とチェックリストを組み立てる。
// 媒体ごとに実際の作業が違う（Xは投稿・Google広告は点検）ため、節を分けて書く。
export function buildPrReminderLines(
  t: Pick<PrTarget, 'name' | 'google_ads' | 'x_pr'>,
  now = new Date(),
) {
  const lines = [
    `${t.name}さん、本日もお疲れさまです。`,
    '本日分の広報をお願いします。',
  ]

  if (t.x_pr) {
    // 日付から選ぶことで、同じ日は誰に送っても同じネタ・翌日は別のネタになる
    const jstDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo' }).format(now)
    const dayIndex = Math.floor(new Date(jstDate).getTime() / 86400000) % X_POST_IDEAS.length

    lines.push(
      '',
      '━━━━━━━━━━━━',
      '【X（旧Twitter）】1投稿',
      '',
      `今日のおすすめネタ：${X_POST_IDEAS[dayIndex]}`,
      '',
      '・写真は良心アプリの議事録・KY活動から選べます',
      `　${APP_URL}`,
      '・迷ったら他のネタでもOK（進捗／ビフォーアフター／重機／安全活動／豆知識／地域の話題）',
      '',
      '※施主の許可がある写真だけ使ってください。',
      '　住所・表札・車のナンバーが写っていないか確認を。',
    )
  }

  if (t.google_ads) {
    lines.push(
      '',
      '━━━━━━━━━━━━',
      '【Google広告】点検5分',
      '',
      '・昨日の費用が想定内か',
      '・検索キーワードを見て、仕事につながらない語は除外に追加',
      '　（例：「解体 求人」「解体 ゲーム」）',
      '・問い合わせ・電話の件数を記録',
      '',
      '※広告文や地域設定（岡山市・倉敷市など）の見直しは週1回でOK',
    )
  }

  return lines
}

export async function sendReminderEmail(to: string, subject: string, bodyLines: string[]) {
  const t = getTransporter()
  if (!t) return
  await t.sendMail({
    from: process.env.GMAIL_USER,
    to,
    subject,
    text: bodyLines.join('\n'),
  })
}

export async function sendReminderPush(supabase: SupabaseClient, workerId: number, title: string, body: string, url: string) {
  ensureVapid()
  if (!vapidConfigured) return
  const { data: subs } = await supabase.from('push_subscriptions').select('*').eq('worker_id', workerId)
  if (!subs || subs.length === 0) return

  await Promise.all(subs.map(async (s: any) => {
    try {
      await webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        JSON.stringify({ title, body, url })
      )
    } catch (e: any) {
      if (e?.statusCode === 404 || e?.statusCode === 410) {
        await supabase.from('push_subscriptions').delete().eq('id', s.id)
      } else {
        console.error('push send failed:', e)
      }
    }
  }))
}

export async function sendLineMessage(lineUserId: string, text: string) {
  await sendLineMessages(lineUserId, [{ type: 'text', text }])
}

// 文字以外（Flex Message など）も送れる版。失敗は投げるので、呼ぶ側で文字だけの送信へ逃がせる
export async function sendLineMessages(lineUserId: string, messages: Record<string, unknown>[]) {
  const token = process.env.LINE_CHANNEL_ACCESS_TOKEN
  if (!token) return
  // 手元の動作確認では LINE の代わりのサーバーに向けられる（LINE_API_BASE）
  const res = await fetch(`${process.env.LINE_API_BASE || 'https://api.line.me'}/v2/bot/message/push`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ to: lineUserId, messages }),
  })
  if (!res.ok) {
    const body = await res.text()
    throw new Error(`LINE push failed: ${res.status} ${body}`)
  }
}

export function projectUrl(path: string, projectId: number) {
  return `${APP_URL}/projects/${projectId}/${path}`
}

const CALENDAR_TYPE_LABELS: Record<string, string> = {
  construction_start: '着工', night_shift: '夜勤', estimate: '見積り', other: 'その他',
}

// JSTの翌日の日付（YYYY-MM-DD）
function jstTomorrow(now = new Date()) {
  const jstNow = new Date(now.getTime() + 9 * 3600 * 1000)
  jstNow.setUTCDate(jstNow.getUTCDate() + 1)
  return jstNow.toISOString().split('T')[0]
}

// 翌日の予定を、通知先の職長ごとにまとめて送る
export async function notifyTomorrowCalendarEvents(supabase: SupabaseClient) {
  const date = jstTomorrow()
  const { data: events } = await supabase.from('calendar_events').select('*').eq('event_date', date)
  if (!events || events.length === 0) return 0

  const { data: recipientRows } = await supabase
    .from('calendar_event_recipients')
    .select('event_id, worker_id')
    .in('event_id', events.map((e: any) => e.id))

  // Slack のチャンネルには、誰宛てかに関係なく明日の予定を1回だけ流す
  try {
    await sendSlack([
      `【明日の予定 ${date.slice(5).replace('-', '/')}】`,
      ...events.map((e: any) => {
        const label = CALENDAR_TYPE_LABELS[e.event_type] ?? 'その他'
        return e.note ? `・【${label}】${e.title}　${e.note}` : `・【${label}】${e.title}`
      }),
    ].join('\n'))
  } catch (e) { console.error('slack send failed:', e) }

  const { data: foremen } = await supabase
    .from('workers').select('id, name, email, line_user_id').eq('is_foreman', true)
  if (!foremen || foremen.length === 0) return 0

  const byWorker = new Map<number, any[]>()
  events.forEach((e: any) => {
    const targets = e.notify_all
      ? foremen.map((f: any) => f.id)
      : (recipientRows ?? []).filter((r: any) => r.event_id === e.id).map((r: any) => r.worker_id)
    targets.forEach((id: number) => byWorker.set(id, [...(byWorker.get(id) ?? []), e]))
  })

  await Promise.all([...byWorker.entries()].map(async ([workerId, list]) => {
    const worker = foremen.find((f: any) => f.id === workerId)
    if (!worker) return

    const lines = [
      `${worker.name}さん、明日の予定をお知らせします。`,
      '',
      ...list.map((e: any) => {
        const label = CALENDAR_TYPE_LABELS[e.event_type] ?? 'その他'
        return e.note ? `【${label}】${e.title}\n${e.note}` : `【${label}】${e.title}`
      }),
    ]

    // メールが失敗しても、プッシュ通知と LINE は送る
    if (worker.email) {
      try { await sendReminderEmail(worker.email, '【良心アプリ】明日の予定', lines) } catch (e) { console.error('mail send failed:', e) }
    }
    await sendReminderPush(supabase, workerId, '明日の予定', list.map((e: any) => e.title).join('、'), `${APP_URL}/calendar`)
    if (worker.line_user_id) {
      try { await sendLineMessage(worker.line_user_id, lines.join('\n')) } catch (e) { console.error('line send failed:', e) }
    }
  }))

  return byWorker.size
}
