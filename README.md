# Slate

A plaintext note taker that lives in the background and pops up on a global shortcut.

Press the shortcut, the window is there with your note. Press it again and it is
gone. Nothing is a document, nothing is a tab, nothing needs saving: one window,
one textarea, one file.

- **Plaintext only.** No formatting, no titles, no database — the note is a text
  file you can `cat`, written in JetBrains Mono.
- **Always running.** Closing the window hides it; Slate keeps living in the tray.
- **Chromeless.** No title bar but the one it draws: the bar at the top is the
  handle, the edges are the borders.
- **One shortcut.** Configurable, global, and it toggles: hidden → shown,
  focused → hidden, behind something → raised.
- **Remembers where it was.** Position, size and the note itself survive a restart.
- **Small.** No runtime dependencies; Electron and the platform.

## Defaults

| | |
| --- | --- |
| Toggle shortcut | `Ctrl+Alt+Space` (`Cmd+Alt+Space` on macOS) |
| Settings | sliders icon at the top right, `Ctrl+,`, or the tray menu |
| Hide the window | `Esc`, the shortcut, or the `×` in the title bar |
| Move the window | drag the title bar |
| Resize the window | drag any edge or corner (5 px borders, 12 px corners) |
| Maximize / restore | double-click the title bar |
| Quit | **Quit Slate** in the tray menu, or `Ctrl+Q` |

The shortcut is captured by clicking it in Settings and pressing the new
combination; a modifier (`Ctrl`, `Alt`, `Super`) is required, and a combination
another application already owns is refused with the old one left in place.
`Ctrl+Alt+Space` rather than the tempting `Ctrl+Shift+Space`, because input
method daemons (IBus and friends) commonly hold the latter — on such a machine
the default would silently never register.

When the window is focused the shortcut hides it. When it is visible but another
application has the focus, the shortcut raises it instead — so the key is never
"hide the thing I was trying to bring back".

## Where things live

In Electron's user-data directory — `~/.config/slate/` on Linux, `~/Library/Application Support/slate/`
on macOS, `%APPDATA%\slate\` on Windows. A development run
(`npm run dev`) uses the same paths with a `-dev` suffix, so it can sit next to
an installed Slate.

| File | Contents |
| --- | --- |
| `note.txt` | the note, written atomically after a pause in typing |
| `settings.json` | `{ "toggleShortcut": "CommandOrControl+Alt+Space" }` |
| `window-state.json` | `{ "x", "y", "width", "height" }` |

## Develop

```bash
npm install
npm run dev        # electron-vite dev server + Electron, HMR
npm run build      # typecheck, then build main/preload/renderer into out/
npm start          # preview the production build
npm run typecheck  # tsc for main/preload and for the renderer
npm run dist:linux # electron-builder AppImage + deb
```

Requires Node 22 or newer.

## Font

The note is set in [JetBrains Mono](https://www.jetbrains.com/lp/mono/) (SIL Open
Font License 1.1), bundled so the app looks the same on a machine that has never
seen the font. The licence travels with it in
[`resources/fonts/JetBrainsMono-OFL.txt`](resources/fonts/JetBrainsMono-OFL.txt).

## License

GPL-3.0-or-later. See [LICENSE](LICENSE).
