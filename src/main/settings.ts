import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { app } from 'electron'

export const DEFAULT_SHORTCUT = 'CommandOrControl+Shift+Space'

export interface Settings {
  toggleShortcut: string
}

function settingsPath(): string {
  return join(app.getPath('userData'), 'settings.json')
}

export function readSettings(): Settings {
  try {
    const parsed = JSON.parse(readFileSync(settingsPath(), 'utf8')) as Partial<Settings>
    const shortcut = parsed.toggleShortcut
    return {
      toggleShortcut: typeof shortcut === 'string' && shortcut.length > 0 ? shortcut : DEFAULT_SHORTCUT
    }
  } catch {
    // No settings yet, or a file that cannot be read back: the defaults answer.
    return { toggleShortcut: DEFAULT_SHORTCUT }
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
