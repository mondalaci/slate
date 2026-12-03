/**
 * PM2 can keep Slate running in the background like any other service:
 *
 *   npm run build
 *   pm2 start ecosystem.config.cjs
 *
 * An explicit Quit (tray menu, Ctrl+Q) exits 0 and stays quit; a crash is
 * restarted.
 */
module.exports = {
  apps: [
    {
      name: 'slate',
      cwd: __dirname,
      script: 'node_modules/electron/dist/electron',
      args: '.',
      interpreter: 'none',
      autorestart: true,
      stop_exit_codes: [0],
      // A GUI app needs the session it belongs to; PM2's daemon may predate it.
      env: {
        DISPLAY: process.env.DISPLAY ?? ':0'
      }
    }
  ]
}
