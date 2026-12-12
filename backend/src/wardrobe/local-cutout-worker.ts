import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import type { InferenceSession } from 'onnxruntime-node'
import sharp from 'sharp'
import { PhotoProcessingError } from './photos.js'

const modelHash = '309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8'
const inputSize = 320
const maxSide = 1024
const maxPixels = 40_000_000
const modelPixels = inputSize * inputSize
const mean = [0.485, 0.456, 0.406]
const deviation = [0.229, 0.224, 0.225]

type Session = { pool: InferenceSession; tensor: typeof import('onnxruntime-node')['Tensor'] }

async function loadModel(path: string): Promise<Session> {
  const weights = await readFile(path)
  if (createHash('sha256').update(weights).digest('hex') !== modelHash) throw new Error('U2Netp model checksum mismatch')
  const { InferenceSession, Tensor } = await import('onnxruntime-node')
  const pool = await InferenceSession.create(weights, {
    executionProviders: ['cpu'], executionMode: 'sequential', graphOptimizationLevel: 'basic',
    interOpNumThreads: 1, intraOpNumThreads: 1, enableCpuMemArena: true, logSeverityLevel: 3,
  })
  return { pool, tensor: Tensor }
}

function inputTensor(rgb: Buffer) {
  let max = 1
  for (const value of rgb) max = Math.max(max, value)
  const input = new Float32Array(modelPixels * 3)
  for (let channel = 0; channel < 3; channel++) {
    for (let pixel = 0; pixel < modelPixels; pixel++) {
      input[channel * modelPixels + pixel] = (rgb[pixel * 3 + channel] / max - mean[channel]) / deviation[channel]
    }
  }
  return input
}

function alphaMask(prediction: Float32Array) {
  if (prediction.length !== modelPixels) throw new Error('U2Netp mask dimensions mismatch')
  let min = Infinity
  let max = -Infinity
  for (const confidence of prediction) {
    min = Math.min(min, confidence)
    max = Math.max(max, confidence)
  }
  if (!Number.isFinite(max - min) || max - min < 0.05) throw new PhotoProcessingError('На фото не удалось отделить вещь от фона.', 422)
  const mask = Buffer.allocUnsafe(modelPixels)
  for (let i = 0; i < modelPixels; i++) {
    const normalized = (prediction[i] - min) / (max - min)
    mask[i] = Math.round(255 * Math.max(0, Math.min(1, (normalized - 0.05) / 0.9)))
  }
  return mask
}

async function removeBackground(image: ReturnType<typeof sharp>, { pool, tensor }: Session) {
  const { data: rgba, info: { width, height } } = await image.autoOrient().resize({ width: maxSide, height: maxSide, fit: 'inside', withoutEnlargement: true })
    .toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const raw = { width, height, channels: 4 as const }
  const rgb = await sharp(rgba, { raw }).flatten({ background: '#ffffff' }).resize(inputSize, inputSize, { fit: 'fill' }).raw().toBuffer()
  const results = await pool.run({ [pool.inputNames[0]]: new tensor('float32', inputTensor(rgb), [1, 3, inputSize, inputSize]) }, [pool.outputNames[0]])
  const prediction = results[pool.outputNames[0]].data
  if (!(prediction instanceof Float32Array)) throw new Error('U2Netp mask type mismatch')
  const mask = await sharp(alphaMask(prediction), { raw: { width: inputSize, height: inputSize, channels: 1 } })
    .resize(width, height, { fit: 'fill' }).toColourspace('b-w').raw().toBuffer()
  for (let i = 0; i < mask.length; i++) rgba[i * 4 + 3] = Math.round(rgba[i * 4 + 3] * mask[i] / 255)
  return sharp(rgba, { raw }).png().toBuffer()
}

// This process owns native inference memory and exits after returning one PNG.
async function main() {
  sharp.cache(false)
  const buffers: Buffer[] = []
  let size = 0
  for await (const chunk of process.stdin) {
    size += chunk.length
    if (size > 6 * 1024 * 1024) throw new Error('Oversized input')
    buffers.push(chunk)
  }
  const image = sharp(Buffer.concat(buffers), { limitInputPixels: maxPixels, sequentialRead: true })
  const session = await loadModel(process.argv[2])
  try {
    const png = await removeBackground(image, session)
    await new Promise<void>((resolve, reject) => process.stdout.write(png, error => error ? reject(error) : resolve()))
  } finally { await session.pool.release() }
}
void main().catch(error => { process.exitCode = error instanceof PhotoProcessingError ? 2 : 1 })
