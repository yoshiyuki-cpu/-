// Supabase（PostgREST）は1回の問い合わせで最大1000行までしか返さない。
// 記録が増えても合計が黙って欠けないよう、無くなるまで続きを取る。
// 呼ぶ側は build の中で必ず .order('id') を付けること（並び順が決まっていないと、ページの境目で取りこぼしや二重が出る）。
//   例：fetchAll((from, to) => supabase.from('labor_entries').select('*').eq('project_id', id).order('id').range(from, to))
export const PAGE_SIZE = 1000

export async function fetchAll<T>(
  build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error?: unknown }>,
): Promise<{ data: T[]; error: unknown }> {
  const rows: T[] = []
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await build(from, from + PAGE_SIZE - 1)
    if (error) return { data: rows, error }
    const chunk = data ?? []
    rows.push(...chunk)
    if (chunk.length < PAGE_SIZE) break
  }
  return { data: rows, error: null }
}
