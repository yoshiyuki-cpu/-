import Anthropic from '@anthropic-ai/sdk'
import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { jstToday } from '@/lib/date'
import { fetchUsageEvents, computeUsageMetrics, toAiPayload, buildUsageAnalysisPrompt } from '@/lib/usageStats'
import { fetchForemanTargets, sendReminderEmail, sendReminderPush, sendLineMessage, sendLineMessages, projectUrl, isJstSunday } from '@/lib/notify'
import { collectSiteStatus } from '@/lib/siteStatus'
import { buildMorningVehicleMessage, loadVehicleGroupIds, morningSites } from '@/lib/vehicleLine'

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })

export const maxDuration = 30

// Vercel CronはCRON_SECRETが設定されていればAuthorizationヘッダーに付けて呼び出す。
// 未設定の環境でも動くよう、設定されている場合のみチェックする。
function isAuthorized(req: NextRequest) {
  const secret = process.env.CRON_SECRET
  if (!secret) return true
  return req.headers.get('authorization') === `Bearer ${secret}`
}

// Vercel Hobbyプランはプロジェクトあたりcron 2件までのため、
// 朝7:50(JST)に「利用状況分析」と「職長への議事録・KY活動リマインド」を1本にまとめて実行する。
async function runUsageAnalysis() {
  const { events, projects, workers } = await fetchUsageEvents(supabase)
  const metrics = computeUsageMetrics(events, projects, workers)
  const stats = toAiPayload(metrics)

  const message = await client.messages.create({
    model: 'claude-haiku-4-5-20251001',
    max_tokens: 900,
    messages: [{ role: 'user', content: buildUsageAnalysisPrompt(stats) }],
  })
  const analysis = (message.content[0] as { text: string }).text.trim()
  await supabase.from('usage_analyses').insert({ analysis, stats })
}

async function runMorningReminder() {
  if (isJstSunday()) return 0

  // 休工の印がある現場は知らせない（lib/siteOff.ts）
  const targets = await fetchForemanTargets(supabase, jstToday())

  await Promise.all(targets.map(async t => {
    const lines = [
      `${t.name}さん、おはようございます。`,
      '本日の議事録・KY活動・道具の確認・重機のグリスをお願いします。',
      '重機を使う現場は、作業を始める前に重機の手入れをして、グリスを入れてください（朝一の重機グリス）。重機を使わない日は「今日は重機を使わない」を押します。',
      '※この4つが済むまで、その現場の人工・処分代は入力できません。',
      '',
      ...t.projects.map(p => `【${p.name}】\n議事録: ${projectUrl('minutes', p.id)}\nKY活動: ${projectUrl('ky', p.id)}\n道具: ${projectUrl('tools', p.id)}\nグリス: ${projectUrl('grease', p.id)}`),
    ]
    // メールが失敗しても、プッシュ通知と LINE は送る
    if (t.email) {
      try { await sendReminderEmail(t.email, '【良心アプリ】本日の議事録・KY活動の入力をお願いします', lines) } catch (e) { console.error('mail send failed:', e) }
    }
    await sendReminderPush(supabase, t.worker_id, '議事録・KY活動の入力', '本日分の議事録・KY活動の記入をお願いします', projectUrl('minutes', t.projects[0].id))
    if (t.line_user_id) {
      try { await sendLineMessage(t.line_user_id, lines.join('\n')) } catch (e) { console.error('line send failed:', e) }
    }
  }))

  return targets.length
}

// 車両管理の LINE グループへ、朝一の重機グリスのボタンと始業点検の案内を1通だけ送る（lib/vehicleLine.ts）。
// グループへの push はグループの人数分の通数に数えられるので、1日1通にまとめている。日曜は送らない
async function runVehicleGroupMorning() {
  if (isJstSunday()) return 0
  const groups = await loadVehicleGroupIds(supabase)
  if (groups.length === 0) return 0
  const today = jstToday()
  const sites = morningSites(await collectSiteStatus(supabase, today))
  // 動く現場が無い日（全部休工など）は送らない（通数を使わない）
  if (sites.length === 0) return 0
  const message = buildMorningVehicleMessage(sites, today)
  let sent = 0
  for (const g of groups) {
    try { await sendLineMessages(g, [message]); sent++ } catch (e) { console.error('vehicle group morning failed:', e) }
  }
  return sent
}

export async function GET(req: NextRequest) {
  if (!isAuthorized(req)) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }

  const results = await Promise.allSettled([runUsageAnalysis(), runMorningReminder(), runVehicleGroupMorning()])
  const [analysisResult, reminderResult, vehicleResult] = results

  if (analysisResult.status === 'rejected') console.error('usage analysis failed:', analysisResult.reason)
  if (reminderResult.status === 'rejected') console.error('morning reminder failed:', reminderResult.reason)
  if (vehicleResult.status === 'rejected') console.error('vehicle group morning failed:', vehicleResult.reason)

  return NextResponse.json({
    ok: true,
    usageAnalysis: analysisResult.status,
    morningReminder: reminderResult.status === 'fulfilled' ? { notified: reminderResult.value } : 'rejected',
    vehicleGroups: vehicleResult.status === 'fulfilled' ? { sent: vehicleResult.value } : 'rejected',
  })
}
