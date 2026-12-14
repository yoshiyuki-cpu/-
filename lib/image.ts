'use client'

// 写真を送る前に縮める（長い辺 1600px・JPEG）。スマホの写真は1枚数MBあり、
// そのまま送ると電波の弱い現場で時間がかかり、写真置き場の容量も早く尽きるため。
// 読めない形式の写真（HEIC を開けない端末など）のときは、元の写真をそのまま返す。
export function shrinkImage(file: File, maxDim = 1600, quality = 0.75): Promise<Blob> {
  return new Promise(resolve => {
    const img = new Image()
    const objectUrl = URL.createObjectURL(file)
    img.onload = () => {
      let { width, height } = img
      if (width > maxDim || height > maxDim) {
        const scale = maxDim / Math.max(width, height)
        width = Math.round(width * scale)
        height = Math.round(height * scale)
      }
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d')
      URL.revokeObjectURL(objectUrl)
      if (!ctx) { resolve(file); return }
      ctx.drawImage(img, 0, 0, width, height)
      canvas.toBlob(b => resolve(b ?? file), 'image/jpeg', quality)
    }
    img.onerror = () => { URL.revokeObjectURL(objectUrl); resolve(file) }
    img.src = objectUrl
  })
}
