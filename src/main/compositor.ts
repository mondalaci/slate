import { connect, type Socket } from 'node:net'

/*
 * Chromium gives a transparent window an ARGB visual only while a compositing
 * manager owns the `_NET_WM_CM_S<screen>` selection, and it asks that once, when
 * it sets up the visuals for its first window. Slate is resurrected by PM2 at
 * login, seconds before Cinnamon's Muffin has even connected to X, so that first
 * window came out opaque: the CSS radius was still there, painted over black,
 * and the corners looked square until the next launch. Waiting for the owner
 * before the window is created is the whole fix.
 *
 * The question is put to the X server directly. No helper binary can name a
 * selection's owner — xprop reads window properties, and xclip would try to
 * receive the selection's contents — and nothing but the X protocol knows.
 */

/** `InternAtom`: name a selection, `GetSelectionOwner`: who has it. */
const INTERN_ATOM = 16
const GET_SELECTION_OWNER = 23

/** A reply to either request is a fixed 32 bytes; the atom or owner is at 8. */
const REPLY_BYTES = 32

/** How long one X connection may stall before it is given up on. */
const CONNECTION_TIMEOUT_MS = 3000

/** How often the compositor's arrival is checked while waiting. */
const POLL_MS = 250

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * The local socket and screen of a `$DISPLAY` such as `:0` or `:0.0`. A remote
 * display has no socket here, and nothing is worth waiting for blind.
 */
function localDisplay(display: string): { path: string; screen: number } | null {
  const match = /^:(\d+)(?:\.(\d+))?$/.exec(display.trim())
  if (match === null) return null
  return { path: `/tmp/.X11-unix/X${match[1]}`, screen: Number(match[2] ?? 0) }
}

/**
 * A pull reader over the socket: whole packets, however they arrive. A closed
 * or failed connection becomes an error at the next read rather than a hang.
 */
function packetReader(socket: Socket): (length: number) => Promise<Buffer> {
  let buffered = Buffer.alloc(0)
  let wake: (() => void) | null = null
  let failure: Error | null = null

  const settle = (error: Error | null): void => {
    failure = error
    wake?.()
    wake = null
  }

  socket.on('data', (chunk: Buffer) => {
    buffered = Buffer.concat([buffered, chunk])
    wake?.()
    wake = null
  })
  socket.on('error', (error: Error) => settle(error))
  socket.on('close', () => settle(new Error('the X connection closed')))

  return async (length: number): Promise<Buffer> => {
    while (buffered.length < length) {
      if (failure !== null) throw failure
      await new Promise<void>((resolve) => {
        wake = resolve
      })
    }
    if (failure !== null) throw failure
    const packet = buffered.subarray(0, length)
    buffered = buffered.subarray(length)
    return packet
  }
}

/** The X connection setup: byte order, protocol version, and no authorization. */
async function handshake(socket: Socket, read: (length: number) => Promise<Buffer>): Promise<void> {
  const request = Buffer.alloc(12)
  request.write('l', 0, 'latin1')
  request.writeUInt16LE(11, 2)
  socket.write(request)

  const header = await read(8)
  if (header[0] !== 1) throw new Error('the X server refused the connection')
  // Vendor string, pixmap formats and screens follow; they are not wanted, but
  // they must leave the stream before the next reply.
  const extra = header.readUInt16LE(6) * 4
  if (extra > 0) await read(extra)
}

async function internAtom(
  socket: Socket,
  read: (length: number) => Promise<Buffer>,
  name: string
): Promise<number> {
  const bytes = Buffer.from(name, 'latin1')
  const padded = (bytes.length + 3) & ~3
  const request = Buffer.alloc(8 + padded)
  request[0] = INTERN_ATOM
  // A request's length field counts its whole 4-byte-aligned size, header word
  // included — not what follows the field, as the name suggests.
  request.writeUInt16LE((8 + padded) / 4, 2)
  request.writeUInt16LE(bytes.length, 4)
  bytes.copy(request, 8)
  socket.write(request)

  const reply = await read(REPLY_BYTES)
  if (reply[0] !== 1) throw new Error('the X server refused an atom')
  return reply.readUInt32LE(8)
}

async function selectionOwner(
  socket: Socket,
  read: (length: number) => Promise<Buffer>,
  atom: number
): Promise<number> {
  const request = Buffer.alloc(8)
  request[0] = GET_SELECTION_OWNER
  request.writeUInt16LE(2, 2)
  request.writeUInt32LE(atom, 4)
  socket.write(request)

  const reply = await read(REPLY_BYTES)
  if (reply[0] !== 1) throw new Error('the X server refused a selection query')
  return reply.readUInt32LE(8)
}

/** The window holding `_NET_WM_CM_<screen>`: 0 when no compositor has started. */
async function compositorOwner(display: { path: string; screen: number }): Promise<number> {
  const socket = connect(display.path)
  try {
    await new Promise<void>((resolve, reject) => {
      socket.once('connect', resolve)
      socket.once('error', reject)
    })
    socket.setTimeout(CONNECTION_TIMEOUT_MS, () => {
      socket.destroy(new Error('the X server did not answer'))
    })

    const read = packetReader(socket)
    await handshake(socket, read)
    const atom = await internAtom(socket, read, `_NET_WM_CM_S${display.screen}`)
    // An atom nobody has ever interned belongs to no one.
    if (atom === 0) return 0
    return await selectionOwner(socket, read, atom)
  } finally {
    socket.destroy()
  }
}

/**
 * Resolve once a compositing manager has claimed the screen, or after
 * `timeoutMs` without one. The answer says whether the window will be able to
 * have transparent corners; a long wait only ever happens when Slate started
 * before the desktop did, which is exactly the case worth waiting out.
 */
export async function waitForCompositor(timeoutMs = 10_000): Promise<boolean> {
  const value = process.env['DISPLAY']
  if (process.platform !== 'linux' || value === undefined) return true
  const display = localDisplay(value)
  if (display === null) return true

  const deadline = Date.now() + timeoutMs
  for (;;) {
    try {
      if ((await compositorOwner(display)) !== 0) return true
    } catch {
      // X may not be listening yet, or a query may have been cut short; both
      // are worth another attempt until the deadline.
    }
    if (Date.now() >= deadline) return false
    await delay(POLL_MS)
  }
}
