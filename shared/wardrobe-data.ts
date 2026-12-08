/** Wire format of the wardrobe database API (`/api/wardrobe/data`). Photos travel as base64 only on writes. */
export type WardrobePhotoType = 'image/png' | 'image/jpeg' | 'image/webp'
export type WardrobePhotoUpload = {
  processing: 'original' | 'background-removed'
  display: string
  displayType: WardrobePhotoType
  original: string
  originalType: WardrobePhotoType
}
/** A photo kept by the server; URLs change whenever the photo is replaced, so browsers may cache them forever. */
export type WardrobeStoredPhoto = { processing: 'original' | 'background-removed'; displayUrl: string; originalUrl: string }

export type WardrobeImportReport = { added: number; skipped: number; failed: { sourceId: number; reason: string }[] }
