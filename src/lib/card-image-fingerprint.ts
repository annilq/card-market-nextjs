import sharp from 'sharp'

export const CARD_FINGERPRINT_VERSION = 'cfp-v1'

/**
 * 卡面视觉指纹：只保存归一化后的哈希与调色板，不保存原图。
 * 用于在主项目与采集项目之间做「以图搜卡」的候选检索，最终归属仍需结合 OCR 属性与人工确认。
 */
export interface CardImageFingerprint {
  version: string
  artPHash: string
  artDHash: string
  fullPHash: string
  palette: number[]
}

export interface CardFingerprintOptions {
  /** 原图内的卡面矩形；用于从海报切图中排除价签和背景。 */
  crop?: { left: number; top: number; width: number; height: number }
}

export interface CardFingerprintSimilarity {
  score: number
  artPHash: number
  artDHash: number
  fullPHash: number
  color: number
}

const TARGET_WIDTH = 50
const TARGET_HEIGHT = 70
const ART_LEFT = 5
const ART_TOP = 7
const ART_WIDTH = 40
const ART_HEIGHT = 56

function bitsToHex(bits: boolean[]): string {
  let hex = ''
  for (let i = 0; i < 64; i += 4) {
    let nibble = 0
    for (let j = 0; j < 4; j += 1) {
      nibble = (nibble << 1) | (bits[i + j] ? 1 : 0)
    }
    hex += nibble.toString(16)
  }
  return hex
}

function hexToBits(hex: string): boolean[] {
  const bits: boolean[] = []
  for (const char of hex) {
    const value = Number.parseInt(char, 16)
    for (let shift = 3; shift >= 0; shift -= 1) bits.push(((value >> shift) & 1) === 1)
  }
  return bits
}

function bitsDistance(a: string, b: string): number {
  const left = hexToBits(a)
  const right = hexToBits(b)
  let distance = 0
  for (let i = 0; i < 64; i += 1) {
    if (left[i] !== right[i]) distance += 1
  }
  return distance
}

function lumaFromRgb(rgb: Buffer, pixelCount: number): Float64Array {
  const luma = new Float64Array(pixelCount)
  for (let i = 0; i < pixelCount; i += 1) {
    const r = rgb[i * 3] ?? 0
    const g = rgb[i * 3 + 1] ?? 0
    const b = rgb[i * 3 + 2] ?? 0
    luma[i] = 0.299 * r + 0.587 * g + 0.114 * b
  }
  return luma
}

function pHashFromLuma(luma: Float64Array, width: number, height: number): string {
  const coefficients: number[] = []
  const size = 8
  for (let v = 0; v < size; v += 1) {
    for (let u = 0; u < size; u += 1) {
      let sum = 0
      for (let y = 0; y < height; y += 1) {
        const cosY = Math.cos(((2 * y + 1) * v * Math.PI) / (2 * height))
        for (let x = 0; x < width; x += 1) {
          const cosX = Math.cos(((2 * x + 1) * u * Math.PI) / (2 * width))
          sum += (luma[y * width + x] ?? 0) * cosX * cosY
        }
      }
      coefficients.push(sum)
    }
  }
  const sorted = [...coefficients].sort((a, b) => a - b)
  const median = sorted[Math.floor(sorted.length / 2)] ?? 0
  return bitsToHex(coefficients.map((value) => value > median))
}

function dHashFromLuma(luma: Float64Array, width: number, height: number): string {
  const bits: boolean[] = []
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width - 1; x += 1) {
      bits.push((luma[y * width + x] ?? 0) > (luma[y * width + x + 1] ?? 0))
    }
  }
  return bitsToHex(bits)
}

async function rawGrayFromRgb(rgb: Buffer, width: number, height: number): Promise<Float64Array> {
  return lumaFromRgb(rgb, width * height)
}

async function resizeRaw(
  rgb: Buffer,
  inputWidth: number,
  inputHeight: number,
  width: number,
  height: number,
): Promise<Buffer> {
  return sharp(rgb, { raw: { width: inputWidth, height: inputHeight, channels: 3 } })
    .resize({ width, height, fit: 'fill' })
    .removeAlpha()
    .raw()
    .toBuffer()
}

function buildPalette(rgb: Buffer, width: number, height: number): number[] {
  const palette: number[] = []
  const blockWidth = width / 4
  const blockHeight = height / 4
  for (let by = 0; by < 4; by += 1) {
    for (let bx = 0; bx < 4; bx += 1) {
      const startX = Math.floor(bx * blockWidth)
      const endX = Math.floor((bx + 1) * blockWidth)
      const startY = Math.floor(by * blockHeight)
      const endY = Math.floor((by + 1) * blockHeight)
      let r = 0
      let g = 0
      let b = 0
      let count = 0
      for (let y = startY; y < endY; y += 1) {
        for (let x = startX; x < endX; x += 1) {
          const offset = (y * width + x) * 3
          r += rgb[offset] ?? 0
          g += rgb[offset + 1] ?? 0
          b += rgb[offset + 2] ?? 0
          count += 1
        }
      }
      const divisor = count > 0 ? count : 1
      palette.push(Math.round(r / divisor), Math.round(g / divisor), Math.round(b / divisor))
    }
  }
  return palette
}

export async function createCardImageFingerprint(
  input: Buffer,
  options: CardFingerprintOptions = {},
): Promise<CardImageFingerprint> {
  let pipeline = sharp(input)
  if (options.crop) {
    pipeline = pipeline.extract(options.crop)
  }
  const normalized = await pipeline
    .rotate()
    .flatten({ background: '#ffffff' })
    .resize({ width: TARGET_WIDTH, height: TARGET_HEIGHT, fit: 'cover', position: 'centre' })
    .removeAlpha()
    .raw()
    .toBuffer()

  const normalizedRgb = Buffer.from(normalized)
  const full32 = await resizeRaw(normalizedRgb, TARGET_WIDTH, TARGET_HEIGHT, 32, 32)
  const fullLuma = await rawGrayFromRgb(full32, 32, 32)
  const fullPHash = pHashFromLuma(fullLuma, 32, 32)

  const artLeft = ART_LEFT
  const artTop = ART_TOP
  const artWidth = Math.min(ART_WIDTH, TARGET_WIDTH - artLeft)
  const artHeight = Math.min(ART_HEIGHT, TARGET_HEIGHT - artTop)
  const artBuffer = await sharp(normalizedRgb, {
    raw: { width: TARGET_WIDTH, height: TARGET_HEIGHT, channels: 3 },
  })
    .extract({ left: artLeft, top: artTop, width: artWidth, height: artHeight })
    .raw()
    .toBuffer()
  const art32 = await sharp(artBuffer, { raw: { width: artWidth, height: artHeight, channels: 3 } })
    .resize({ width: 32, height: 32, fit: 'fill' })
    .raw()
    .toBuffer()
  const artLuma = await rawGrayFromRgb(art32, 32, 32)
  const artPHash = pHashFromLuma(artLuma, 32, 32)
  const dHashRgb = await sharp(artBuffer, { raw: { width: artWidth, height: artHeight, channels: 3 } })
    .resize({ width: 9, height: 8, fit: 'fill' })
    .raw()
    .toBuffer()
  const dHashLuma = await rawGrayFromRgb(dHashRgb, 9, 8)
  const artDHash = dHashFromLuma(dHashLuma, 9, 8)

  return {
    version: CARD_FINGERPRINT_VERSION,
    artPHash,
    artDHash,
    fullPHash,
    palette: buildPalette(normalizedRgb, TARGET_WIDTH, TARGET_HEIGHT),
  }
}

export function isCardImageFingerprint(value: unknown): value is CardImageFingerprint {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Record<string, unknown>
  return (
    typeof candidate.version === 'string' &&
    typeof candidate.artPHash === 'string' &&
    /^[0-9a-f]{16}$/i.test(candidate.artPHash) &&
    typeof candidate.artDHash === 'string' &&
    /^[0-9a-f]{16}$/i.test(candidate.artDHash) &&
    typeof candidate.fullPHash === 'string' &&
    /^[0-9a-f]{16}$/i.test(candidate.fullPHash) &&
    Array.isArray(candidate.palette) &&
    candidate.palette.length === 48 &&
    candidate.palette.every((entry) => typeof entry === 'number' && Number.isFinite(entry))
  )
}

function colorSimilarity(a: number[], b: number[]): number {
  const length = Math.min(a.length, b.length)
  if (length === 0) return 0
  let total = 0
  for (let i = 0; i < length; i += 1) total += Math.abs((a[i] ?? 0) - (b[i] ?? 0))
  return Math.max(0, 1 - total / (length * 255))
}

export function compareCardImageFingerprints(
  a: CardImageFingerprint,
  b: CardImageFingerprint,
): CardFingerprintSimilarity {
  const artPHash = 1 - bitsDistance(a.artPHash, b.artPHash) / 64
  const artDHash = 1 - bitsDistance(a.artDHash, b.artDHash) / 64
  const fullPHash = 1 - bitsDistance(a.fullPHash, b.fullPHash) / 64
  const color = colorSimilarity(a.palette, b.palette)
  const score = Math.max(
    0,
    Math.min(1, 0.35 * artPHash + 0.25 * artDHash + 0.15 * fullPHash + 0.25 * color),
  )
  return { score, artPHash, artDHash, fullPHash, color }
}
