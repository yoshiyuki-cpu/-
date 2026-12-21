import type { SupabaseClient } from '@supabase/supabase-js'

// 圏外の二重よけ（2026-12-21 社長の依頼「圏外の二重よけを直して」）。
// 電波が弱いと、記録は台帳に届いたのに「届いた」という知らせだけがスマホに戻らないことがある。
// するとアプリは送れなかったと思って端末に貯め、つながったときにもう一度送るので、同じ記録が2回入っていた
// （アプリを2つの画面で開いていて、両方が貯めた分を送ったときも同じ）。
// そこで記録1行ごとに「受付番号」（client_key）を付けて送る。同じ番号の2回目はDBが断る（unique）ので、
// 断られたら「もう届いていた」とみなして、送れたことにする。
// 受付番号の欄は supabase-schema-offline-dedupe.sql で足す。まだ足していないDBでは、番号を外して今まで通り送る。

export const CLIENT_KEY = 'client_key'

type Row = Record<string, unknown>
type DbError = { code?: string; message?: string; details?: string | null } | null

export function newClientKey(): string {
  const c = globalThis.crypto
  if (c && typeof c.randomUUID === 'function') return c.randomUUID()
  // randomUUID の無い古い端末向け。重ならなければよいので、時刻と乱数を並べる
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`
}

// まだ受付番号の無い行に番号を付ける（付いている行はそのまま。送り直しでも同じ番号を使うため）
export function withClientKeys(rows: Row[]): Row[] {
  return rows.map(r => (r[CLIENT_KEY] ? r : { ...r, [CLIENT_KEY]: newClientKey() }))
}

export function hasAllKeys(rows: Row[]) {
  return rows.every(r => !!r[CLIENT_KEY])
}

// 同じ受付番号の2回目で断られた（23505 = 重なり。どの決まりで断られたかは文に出る）
export function isDuplicateKey(error: DbError) {
  return !!error && error.code === '23505' && `${error.message ?? ''} ${error.details ?? ''}`.includes(CLIENT_KEY)
}

// 受付番号の欄がまだ無い（SQL 未実行）
export function isMissingKeyColumn(error: DbError) {
  return !!error && (error.code === 'PGRST204' || error.code === '42703') && (error.message ?? '').includes(CLIENT_KEY)
}

function stripKey(r: Row): Row {
  const rest = { ...r }
  delete rest[CLIENT_KEY]
  return rest
}

// 受付番号の欄が無いと分かった表（開いている間だけ覚える。毎回断られてから送り直さないように）
const noKeyTables = new Set<string>()

// 1回だけ入れる。同じ受付番号の行がもう入っていたら、何もせずに送れたことにする（duplicate: true）
export async function insertOnce(supabase: SupabaseClient, table: string, rows: Row[]): Promise<{ error: DbError; duplicate: boolean }> {
  if (noKeyTables.has(table)) {
    const { error } = await supabase.from(table).insert(rows.map(stripKey))
    return { error, duplicate: false }
  }
  const { error } = await supabase.from(table).insert(rows)
  if (isDuplicateKey(error)) return { error: null, duplicate: true }
  if (isMissingKeyColumn(error)) {
    noKeyTables.add(table)
    const res = await supabase.from(table).insert(rows.map(stripKey))
    return { error: res.error, duplicate: false }
  }
  return { error, duplicate: false }
}
