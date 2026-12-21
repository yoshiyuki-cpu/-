'use client'
import { useSyncExternalStore } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { insertOnce, withClientKeys, hasAllKeys } from '@/lib/insertOnce'

// 圏外での入力を端末に貯めておき、つながったら送る。
//
// 解体現場は地下や山あいで回線が切れる。切れている間に押した「保存する」を
// 失敗にせず端末に置き、つながった時に自動で送る。写真は大きいので対象外
// （文字の記録だけ：人工・廃材・燃料代・車両代・経費）。
//
// 送れなかった理由が「回線」なら次につながった時に再送、「DBに断られた」なら
// 再送しても無駄なので印を付けて画面に出し、本人が消せるようにする。
//
// 記録には1行ごとに受付番号（client_key）を付けてから送り、貯めるときも同じ番号のまま貯める。
// 実は届いていた記録をもう一度送っても、同じ番号なのでDBが断り、2回は入らない（lib/insertOnce.ts）。
export type QueuedInsert = {
  id: string
  table: string
  rows: Record<string, unknown>[]
  label: string          // 画面に出す説明（例：「福田 人工 3名」）
  createdAt: string
  error?: string         // DBに断られたときの理由
}

const KEY = 'ryoshin_offline_queue'
const EVENT = 'ryoshin-offline-change'

function read(): QueuedInsert[] {
  try { return JSON.parse(localStorage.getItem(KEY) || '[]') } catch { return [] }
}
function write(list: QueuedInsert[]) {
  try { localStorage.setItem(KEY, JSON.stringify(list)) } catch { /* 保存できない端末では諦める */ }
  window.dispatchEvent(new Event(EVENT))
}

export function isOffline() {
  return typeof navigator !== 'undefined' && navigator.onLine === false
}

// supabase-js は回線が無いとき error.message に fetch の失敗が入る。DBの断りと区別する
export function isNetworkError(error: { message?: string; code?: string } | null | undefined) {
  if (!error) return false
  if (error.code) return false   // PostgREST のエラーコードがあればDB側の断り
  const m = (error.message ?? '').toLowerCase()
  return m.includes('fetch') || m.includes('network') || m.includes('load failed') || m.includes('timeout')
}

export function enqueue(table: string, rows: Record<string, unknown>[], label: string) {
  const item: QueuedInsert = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    table, rows, label, createdAt: new Date().toISOString(),
  }
  write([...read(), item])
  return item
}

export function listQueue() { return read() }

export function removeQueued(id: string) {
  write(read().filter(q => q.id !== id))
}

// 保存する。圏外なら端末に貯める。回線以外の理由で断られたら 'error'。
// 「くわしく入力」と「今日の入力」で共通。受付番号を付けてから送るので、貯めて送り直しても二重にならない
export async function saveOrQueue(supabase: SupabaseClient, table: string, rows: Record<string, unknown>[], label: string): Promise<'sent' | 'queued' | 'error'> {
  const keyed = withClientKeys(rows)
  if (isOffline()) { enqueue(table, keyed, label); return 'queued' }
  const { error } = await insertOnce(supabase, table, keyed)
  if (!error) return 'sent'
  if (isNetworkError(error)) { enqueue(table, keyed, label); return 'queued' }
  return 'error'
}

let flushing = false

// 貯めた分を順に送る。回線の失敗はそこで止めて次回に回す
export async function flushQueue(supabase: SupabaseClient): Promise<{ sent: number; kept: number }> {
  if (flushing) return { sent: 0, kept: read().length }
  flushing = true
  let sent = 0
  try {
    for (const item of read()) {
      if (item.error) continue   // 断られた分は本人が判断する
      // この直しより前に貯めた分には受付番号が無い。送る前に番号を付けて貯め直す（次に送り直すときも同じ番号になるように）
      let rows = item.rows
      if (!hasAllKeys(rows)) {
        rows = withClientKeys(rows)
        write(read().map(q => q.id === item.id ? { ...q, rows } : q))
      }
      // 同じ番号の記録がもう入っていたとき（実は前に届いていた・別の画面が先に送った）も、送れたことにして消す
      const { error } = await insertOnce(supabase, item.table, rows)
      if (!error) { removeQueued(item.id); sent++; continue }
      if (isNetworkError(error)) break
      // DBに断られた。理由を付けて残す
      write(read().map(q => q.id === item.id ? { ...q, error: error.message } : q))
    }
  } finally {
    flushing = false
  }
  return { sent, kept: read().length }
}

function subscribe(cb: () => void) {
  window.addEventListener(EVENT, cb)
  window.addEventListener('storage', cb)
  return () => { window.removeEventListener(EVENT, cb); window.removeEventListener('storage', cb) }
}
let cachedRaw: string | null = null
let cachedList: QueuedInsert[] = []
function snapshot() {
  let raw: string | null = null
  try { raw = localStorage.getItem(KEY) } catch { raw = null }
  if (raw !== cachedRaw) { cachedRaw = raw; cachedList = read() }
  return cachedList
}
const EMPTY: QueuedInsert[] = []
export function useOfflineQueue(): QueuedInsert[] {
  return useSyncExternalStore(subscribe, snapshot, () => EMPTY)
}
