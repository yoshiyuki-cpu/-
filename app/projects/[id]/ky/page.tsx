'use client'
import { useEffect, useState, useRef } from 'react'
import { supabase, KyPhoto } from '@/lib/supabase'
import { useParams, useRouter } from 'next/navigation'
import { jstToday } from '@/lib/date'


export default function KyPage() {
  const { id } = useParams()
  const router = useRouter()
  const cameraInputRef = useRef<HTMLInputElement>(null)
  const albumInputRef = useRef<HTMLInputElement>(null)
  const [photos, setPhotos] = useState<KyPhoto[]>([])
  const [loading, setLoading] = useState(true)
  const [uploading, setUploading] = useState(false)
  const [uploadDate, setUploadDate] = useState(jstToday())
  const [enlarged, setEnlarged] = useState<KyPhoto | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<KyPhoto | null>(null)
  const [deleting, setDeleting] = useState(false)

  useEffect(() => { load() }, [id])

  async function load() {
    setLoading(true)
    const { data } = await supabase
      .from('ky_photos')
      .select('*')
      .eq('project_id', id)
      .order('date', { ascending: false })
    setPhotos(data ?? [])
    setLoading(false)
  }

  // 撮影・アルバムどちらの入力欄からでも呼ばれるので、両方まとめて空に戻す
  function clearInputs() {
    if (cameraInputRef.current) cameraInputRef.current.value = ''
    if (albumInputRef.current) albumInputRef.current.value = ''
  }

  async function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file || uploading) return
    setUploading(true)

    // アルバムから選んだ写真は拡張子が付かない事もあるので、無い時はjpgとして扱う
    const dot = file.name.lastIndexOf('.')
    const ext = dot > 0 ? file.name.slice(dot + 1).toLowerCase() : 'jpg'
    const path = `ky/${id}/${Date.now()}.${ext}`

    const { error: uploadError } = await supabase.storage
      .from('project-files')
      .upload(path, file, { cacheControl: '3600', upsert: false })

    if (uploadError) {
      alert('アップロードに失敗しました: ' + uploadError.message)
      setUploading(false)
      clearInputs()
      return
    }

    const { data: urlData } = supabase.storage.from('project-files').getPublicUrl(path)

    const { error: insertError } = await supabase.from('ky_photos').insert({
      project_id: Number(id),
      date: uploadDate,
      photo_url: urlData.publicUrl,
    })
    if (insertError) {
      // 記録できなかった写真は、置いたファイルも片付ける（どこからも見えないファイルを残さない）
      await supabase.storage.from('project-files').remove([path])
      alert('保存できませんでした。もう一度お試しください。')
      setUploading(false)
      clearInputs()
      return
    }

    await load()
    setUploading(false)
    clearInputs()
  }

  async function confirmDelete() {
    if (!deleteTarget) return
    setDeleting(true)
    // 先に記録を消す。記録が消せなかったのにファイルだけ消すと、見られない写真が一覧に残るため
    const { error } = await supabase.from('ky_photos').delete().eq('id', deleteTarget.id)
    if (error) {
      setDeleting(false)
      alert('削除できませんでした。もう一度お試しください。')
      return
    }
    // Storage上のファイルを削除
    const path = deleteTarget.photo_url.split('/project-files/')[1]
    if (path) await supabase.storage.from('project-files').remove([path])
    setDeleteTarget(null)
    setDeleting(false)
    setEnlarged(null)
    await load()
  }

  return (
    <div>
      {/* 拡大表示モーダル */}
      {enlarged && (
        <div className="fixed inset-0 z-50 bg-black/90 flex flex-col" onClick={() => setEnlarged(null)}>
          <div className="flex justify-between items-center px-4 py-3" onClick={e => e.stopPropagation()}>
            <p className="text-white font-medium">{enlarged.date}</p>
            <div className="flex gap-3">
              <button
                onClick={() => { setDeleteTarget(enlarged) }}
                className="text-red-400 text-sm border border-red-400 px-3 py-1 rounded">
                削除
              </button>
              <button onClick={() => setEnlarged(null)} className="text-white text-2xl leading-none">✕</button>
            </div>
          </div>
          <div className="flex-1 flex items-center justify-center p-4" onClick={() => setEnlarged(null)}>
            <img src={enlarged.photo_url} alt={enlarged.date}
              className="max-w-full max-h-full object-contain rounded" />
          </div>
        </div>
      )}

      {/* 削除確認モーダル */}
      {deleteTarget && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 px-4">
          <div className="bg-white rounded-xl shadow-xl p-6 w-full max-w-sm">
            <h3 className="font-bold text-lg mb-2">削除の確認</h3>
            <p className="text-sm text-gray-600 mb-4">
              {deleteTarget.date} のKY写真を削除しますか？<br />この操作は元に戻せません。
            </p>
            <div className="flex gap-3">
              <button onClick={() => setDeleteTarget(null)}
                className="flex-1 py-2 border rounded-lg text-gray-600">キャンセル</button>
              <button onClick={confirmDelete} disabled={deleting}
                className="flex-1 py-2 bg-red-600 text-white rounded-lg font-medium disabled:opacity-50">
                {deleting ? '削除中...' : '削除する'}
              </button>
            </div>
          </div>
        </div>
      )}

      <button onClick={() => router.back()} className="text-blue-600 text-sm mb-3 py-1">← 現場詳細</button>
      <h1 className="text-xl font-bold mb-4">KY活動</h1>

      {/* アップロードエリア */}
      <div className="bg-white rounded-lg shadow p-4 mb-5">
        <div className="mb-3">
          <label className="block text-sm font-medium mb-1">日付</label>
          <input type="date" className="w-full border rounded px-3 py-3"
            value={uploadDate} onChange={e => setUploadDate(e.target.value)} />
        </div>
        {uploading ? (
          <div className="flex flex-col items-center justify-center w-full border-2 border-dashed border-gray-200 bg-gray-50 rounded-lg py-6">
            <div className="text-2xl mb-1">⏳</div>
            <p className="text-sm text-gray-500">アップロード中...</p>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            {/* その場で撮る場合はカメラを直接起動する */}
            <label className="flex flex-col items-center justify-center border-2 border-dashed border-blue-300 bg-blue-50 hover:bg-blue-100 rounded-lg py-6 cursor-pointer transition">
              <div className="text-3xl mb-1">📷</div>
              <p className="text-sm font-medium text-blue-700">撮影する</p>
              <p className="text-xs text-gray-400 mt-1">カメラが開きます</p>
              <input
                ref={cameraInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                onChange={handleFileSelect}
              />
            </label>
            {/* 撮影済みの写真を使う場合。capture を付けないとアルバムから選べる */}
            <label className="flex flex-col items-center justify-center border-2 border-dashed border-blue-300 bg-blue-50 hover:bg-blue-100 rounded-lg py-6 cursor-pointer transition">
              <div className="text-3xl mb-1">🖼️</div>
              <p className="text-sm font-medium text-blue-700">アルバムから選ぶ</p>
              <p className="text-xs text-gray-400 mt-1">カメラフォルダ</p>
              <input
                ref={albumInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={handleFileSelect}
              />
            </label>
          </div>
        )}
        <p className="text-xs text-gray-400 mt-2 text-center">KY用紙の写真を登録してください</p>
      </div>

      {/* 写真一覧 */}
      {loading && <p className="text-center py-10 text-gray-500">読み込み中...</p>}
      {!loading && photos.length === 0 && (
        <p className="text-gray-400 text-center py-10">写真がありません</p>
      )}

      <div className="grid grid-cols-2 gap-3">
        {photos.map(p => (
          <button key={p.id} onClick={() => setEnlarged(p)}
            className="bg-white rounded-lg shadow overflow-hidden text-left">
            <img src={p.photo_url} alt={p.date}
              className="w-full aspect-[4/3] object-cover" />
            <p className="text-xs text-gray-600 px-2 py-1.5 font-medium">{p.date}</p>
          </button>
        ))}
      </div>
    </div>
  )
}
