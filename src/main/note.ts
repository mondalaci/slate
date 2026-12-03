import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { app } from 'electron'

function notePath(): string {
  return join(app.getPath('userData'), 'note.txt')
}

export function loadNote(): string {
  try {
    return readFileSync(notePath(), 'utf8')
  } catch {
    // A first launch has no note; an unreadable one is treated the same way
    // rather than taking the app down with it.
    return ''
  }
}

/**
 * Writes through a temporary file and a rename, so a crash mid-write leaves the
 * previous note intact instead of a truncated one. Saves arrive on every pause
 * in typing, so this is the hot path of the app.
 */
export function saveNote(content: string): void {
  const file = notePath()
  const temp = `${file}.tmp`
  try {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(temp, content, 'utf8')
    renameSync(temp, file)
  } catch (error) {
    console.error('Slate: the note could not be written:', error)
  }
}
