// 圏外の二重よけ（lib/insertOnce.ts・lib/offlineQueue.ts）の検算。 node scripts/check-offline-dedupe.mjs
// 本物のDBの代わりに、受付番号（client_key）が重なると断る仮の表を使う。
import { registerHooks } from 'node:module'

// lib の中の「@/lib/…」の import を、このリポジトリの .ts として読む（Next.js の別名と同じ読み方）
registerHooks({
  resolve: (specifier, context, next) =>
    next(specifier.startsWith('@/') ? new URL(`../${specifier.slice(2)}.ts`, import.meta.url).href : specifier, context),
})

// 端末の保存場所（localStorage）と画面（window）の代わり
const store = new Map()
globalThis.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) }
globalThis.window = { dispatchEvent: () => true, addEventListener: () => {}, removeEventListener: () => {} }
const setOnline = on => Object.defineProperty(globalThis, 'navigator', { value: { onLine: on }, configurable: true })
setOnline(true)

const { saveOrQueue, flushQueue, listQueue } = await import('../lib/offlineQueue.ts')
const { insertOnce } = await import('../lib/insertOnce.ts')

// 仮のDB。mode で「届いたのに返事が戻らない」「受付番号の欄がまだ無い」をまねる
function fakeDb() {
  const tables = {}
  const db = {
    mode: 'ok', tables,
    from(table) {
      return {
        insert: async rows => {
          const t = (tables[table] ??= [])
          if (db.mode === 'noColumn' && rows.some(r => 'client_key' in r)) {
            return { error: { code: 'PGRST204', message: `Could not find the 'client_key' column of '${table}' in the schema cache` } }
          }
          if (db.mode === 'otherError') return { error: { code: '23503', message: 'insert or update violates foreign key constraint' } }
          const hit = rows.find(r => r.client_key && t.some(x => x.client_key === r.client_key))
          if (hit) {
            return { error: { code: '23505', message: `duplicate key value violates unique constraint "${table}_client_key_key"`, details: `Key (client_key)=(${hit.client_key}) already exists.` } }
          }
          t.push(...rows.map(r => ({ ...r })))
          if (db.mode === 'lostReply') return { error: { message: 'TypeError: Failed to fetch' } }
          return { error: null }
        },
      }
    },
  }
  return db
}

let ng = 0
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  if (!ok) ng++
  console.log(`${ok ? 'OK' : 'NG'} ${name}: ${JSON.stringify(got)}${ok ? '' : ` （期待 ${JSON.stringify(want)}）`}`)
}
const reset = () => { store.clear(); setOnline(true) }
const labor = [{ project_id: 1, worker_id: 10, date: '2026-12-21', amount: 16500 }, { project_id: 1, worker_id: 11, date: '2026-12-21', amount: 8250 }]

// 1) 届いたのに「届いた」が戻らなかった → 貯める → つながって送り直しても2回は入らない
{
  reset(); const db = fakeDb()
  db.mode = 'lostReply'
  eq('1 返事が戻らない保存は「貯めた」になる', await saveOrQueue(db, 'labor_entries', labor, '人工 2名'), 'queued')
  eq('1 台帳にはもう2行入っている', db.tables.labor_entries.length, 2)
  db.mode = 'ok'
  const r = await flushQueue(db)
  eq('1 送り直しは「送れた」として片付く', [r.sent, r.kept], [1, 0])
  eq('1 台帳は2行のまま（二重にならない）', db.tables.labor_entries.length, 2)
}

// 2) 圏外で貯めた分を、2つの画面が両方送った → 2回目は断られて片付く
{
  reset(); const db = fakeDb()
  setOnline(false)
  eq('2 圏外の保存は「貯めた」になる', await saveOrQueue(db, 'waste_entries', [{ project_id: 1, quantity: 2 }], '廃材'), 'queued')
  eq('2 台帳にはまだ入っていない', db.tables.waste_entries?.length ?? 0, 0)
  setOnline(true)
  const saved = store.get('ryoshin_offline_queue')
  eq('2 1つめの画面が送る', (await flushQueue(db)).sent, 1)
  store.set('ryoshin_offline_queue', saved)   // 2つめの画面は、送る前の貯めた分を持っている
  eq('2 2つめの画面が送っても「送れた」になる', (await flushQueue(db)).sent, 1)
  eq('2 台帳は1行だけ', db.tables.waste_entries.length, 1)
  eq('2 貯めた分は空になる', listQueue().length, 0)
}

// 3) この直しより前に貯めた分（受付番号が無い）も、送る前に番号を付けて貯め直すので二重にならない
{
  reset(); const db = fakeDb()
  store.set('ryoshin_offline_queue', JSON.stringify([{ id: 'old-1', table: 'other_entries', rows: [{ project_id: 1, amount: 5000 }], label: '経費', createdAt: '2026-12-20T00:00:00Z' }]))
  db.mode = 'lostReply'
  eq('3 返事が戻らず残る', (await flushQueue(db)).kept, 1)
  eq('3 残った分に受付番号が付いている', !!listQueue()[0].rows[0].client_key, true)
  db.mode = 'ok'
  eq('3 次の送り直しで片付く', (await flushQueue(db)).sent, 1)
  eq('3 台帳は1行だけ', db.tables.other_entries.length, 1)
}

// 4) まだ SQL を流していないDB → 受付番号を外して今まで通り入る
{
  reset(); const db = fakeDb()
  db.mode = 'noColumn'
  eq('4 SQL 未実行でも保存できる', await saveOrQueue(db, 'other_entries', [{ project_id: 2, amount: 3000 }], '経費'), 'sent')
  eq('4 受付番号なしで入っている', 'client_key' in db.tables.other_entries[0], false)
  eq('4 次からも保存できる', await saveOrQueue(db, 'other_entries', [{ project_id: 2, amount: 4000 }], '経費'), 'sent')
  eq('4 台帳は2行', db.tables.other_entries.length, 2)
}

// 5) 受付番号とは関係のない断り（現場が無いなど）は、今まで通り「保存できませんでした」
{
  reset(); const db = fakeDb()
  db.mode = 'otherError'
  eq('5 ほかの断りはエラーのまま', await saveOrQueue(db, 'labor_entries', labor, '人工'), 'error')
  const r = await insertOnce(db, 'labor_entries', [{ project_id: 9, client_key: 'x' }])
  eq('5 重なりとは見なさない', r.duplicate, false)
}

// 6) 別々に保存した同じ内容（同じ人を2回選んだなど）は、番号が違うので両方入る（二重よけは同じ保存の送り直しだけ）
{
  reset(); const db = fakeDb()
  await saveOrQueue(db, 'labor_entries', [labor[0]], '人工')
  await saveOrQueue(db, 'labor_entries', [labor[0]], '人工')
  eq('6 別の保存は別の記録', db.tables.labor_entries.length, 2)
}

console.log(ng ? `\nNG ${ng} 件` : '\nすべて合っています')
process.exit(ng ? 1 : 0)
