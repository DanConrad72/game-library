// Light bar colours for PS4 controllers. Game Library's controller engine reads them from
// controller-lights.json in the data folder and picks up changes within half a second.

import { app } from 'electron'
import fs from 'fs'
import path from 'path'
import type { LightBrightness } from '../shared/types'
import { getSettings } from './store'

/** How bright each level is (share of full brightness). */
export const LIGHT_LEVELS: Record<LightBrightness, number> = { off: 0, low: 0.12, medium: 0.4, high: 1 }

/** Like a PS4: controller 1 blue, 2 red, 3 green, 4 pink. */
export const DEFAULT_LIGHT_COLORS = ['#0000ff', '#ff0000', '#00ff00', '#ff0080']

export const isHexColor = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)

export function lightColors(): string[] {
  const saved = getSettings().lightColors ?? []
  return DEFAULT_LIGHT_COLORS.map((d, i) => (isHexColor(saved[i]) ? saved[i].toLowerCase() : d))
}

export function lightBrightness(): LightBrightness {
  const b = getSettings().lightBrightness
  return b in LIGHT_LEVELS ? b : 'medium'
}

/** Writes the colours (brightness applied) for the controller engine. */
export function writeLights(): void {
  const level = LIGHT_LEVELS[lightBrightness()]
  const colors = lightColors().map((hex) => [1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * level)))
  const file = path.join(app.getPath('userData'), 'controller-lights.json')
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file + '.tmp', JSON.stringify({ colors }))
    fs.renameSync(file + '.tmp', file)
  } catch {
    // The engine keeps its last colours; the next change writes again.
  }
}
