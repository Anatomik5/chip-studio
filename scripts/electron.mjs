// Bundles the Electron main and preload scripts; with --dev also starts Vite and opens the window.
import { spawn } from 'node:child_process'
import { build } from 'esbuild'

await build({ entryPoints: ['electron/main.ts', 'electron/preload.ts'], bundle: true, platform: 'node', format: 'cjs', target: 'node22', external: ['electron'], outdir: 'dist-electron', outExtension: { '.js': '.cjs' } })

await build({ entryPoints: ['electron/hdlWorker.ts'], bundle: true, platform: 'node', format: 'cjs', target: 'node22', packages: 'external', outfile: 'dist-electron/hdlWorker.cjs' })

if (process.argv.includes('--dev')) {
  const [{ createServer }, { default: electron }] = await Promise.all([import('vite'), import('electron')])
  const server = await createServer()
  await server.listen()
  const child = spawn(electron, ['.'], { stdio: 'inherit', env: { ...process.env, CHIP_STUDIO_DEV_URL: server.resolvedUrls.local[0] } })
  child.on('exit', async code => { await server.close(); process.exit(code ?? 0) })
}
