import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { app } from 'electron'
import type { Theme } from '@shared/api'

export const DEFAULT_SHORTCUT = 'CommandOrControl+Alt+Space'

/**
 * Slate has always been a dark note, so that is what an install without a
 * theme setting keeps getting. `system` and `light` are one click away in
 * Settings.
 */
export const DEFAULT_THEME: Theme = 'dark'

export interface Settings {
  toggleShortcut: string
  theme: Theme
}

const THEMES: readonly Theme[] = ['dark', 'light', 'system']

export function isTheme(value: unknown): value is Theme {
  return typeof value === 'string' && (THEMES as readonly string[]).includes(value)
}

export function defaultSettings(): Settings {
  return { toggleShortcut: DEFAULT_SHORTCUT, theme: DEFAULT_THEME }
}

function settingsPath(): string {
  return join(app.getPath('userData'), 'settings.json')
}

export function readSettings(): Settings {
  try {
    const parsed = JSON.parse(readFileSync(settingsPath(), 'utf8')) as Partial<Settings>
    const shortcut = parsed.toggleShortcut
    return {
      toggleShortcut: typeof shortcut === 'string' && shortcut.length > 0 ? shortcut : DEFAULT_SHORTCUT,
      // An unknown theme (a hand-edited file, a newer Slate) is not a reason to
      // fail: the default palette answers, as it does for a missing setting.
      theme: isTheme(parsed.theme) ? parsed.theme : DEFAULT_THEME
    }
  } catch {
    // No settings yet, or a file that cannot be read back: the defaults answer.
    return defaultSettings()
  }
}

export function writeSettings(settings: Settings): void {
  const file = settingsPath()
  const temp = `${file}.tmp`
  try {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(temp, JSON.stringify(settings, null, 2))
    renameSync(temp, file)
  } catch (error) {
    console.error('Slate: settings could not be written:', error)
  }
}
