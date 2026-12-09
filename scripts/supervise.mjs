#!/usr/bin/env node
// Keeps one local service running: restarts it when it exits, when its code changes
// and when its health check stops answering. Used by the launchd agents in scripts/autostart.sh.
//
//   node scripts/supervise.mjs backend
//   node scripts/supervise.mjs frontend
import { spawn } from 'node:child_process'
import { createWriteStream, existsSync, mkdirSync, renameSync, statSync, watch } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const services = {
  backend: {
    cwd: join(root, 'backend'),
    args: ['--import', 'tsx', 'src/server.ts'],
    health: 'http://127.0.0.1:8787/api/health',
    // Code the server imports; `.env` is read once at start.
    watch: [join(root, 'backend', 'src'), join(root, 'shared'), join(root, 'backend', '.env')],
    watchSkip: /(^|\/)(tests|evals)\//,
    watchExt: /\.(ts|js|mjs|json)$|(^|\/)\.env$/,
  },
  frontend: {
    cwd: join(root, 'frontend'),
    args: ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5173', '--strictPort'],
    health: 'http://127.0.0.1:5173/',
    // Vite reloads changed files itself; only its own config needs a restart.
    watch: [join(root, 'frontend', 'vite.config.ts')],
    watchExt: /vite\.config\.ts$/,
  },
}

const name = process.argv[2]
const service = services[name]
if (!service) {
  console.error(`Usage: supervise.mjs <${Object.keys(services).join('|')}>`)
  process.exit(2)
}

const logDir = join(homedir(), 'Library', 'Logs', 'ai-agents-hse')
mkdirSync(logDir, { recursive: true })
const logPath = join(logDir, `${name}.log`)
const maxLogBytes = 5 * 1024 * 1024
let log = openLog()

function openLog() {
  if (existsSync(logPath) && statSync(logPath).size > maxLogBytes) renameSync(logPath, `${logPath}.1`)
  return createWriteStream(logPath, { flags: 'a' })
}
function write(text) {
  log.write(text)
  if (log.bytesWritten > maxLogBytes) { log.end(); log = openLog() }
}
function note(message) { write(`[supervisor ${new Date().toISOString()}] ${message}\n`) }

let child = null
let stopping = null
let shuttingDown = false
let startedAt = 0
let backoffMs = 1000
let failedChecks = 0
let restartTimer = null

function start() {
  restartTimer = null
  if (shuttingDown || child) return
  startedAt = Date.now()
  failedChecks = 0
  note(`starting ${name}`)
  child = spawn(process.execPath, service.args, { cwd: service.cwd, env: { ...process.env, FORCE_COLOR: '0' }, stdio: ['ignore', 'pipe', 'pipe'] })
  child.stdout.on('data', chunk => write(chunk))
  child.stderr.on('data', chunk => write(chunk))
  child.on('exit', (code, signal) => {
    const lived = Date.now() - startedAt
    child = null
    const wanted = stopping
    stopping = null
    note(`${name} exited (code ${code ?? '-'}, signal ${signal ?? '-'}) after ${Math.round(lived / 1000)}s`)
    if (shuttingDown) return process.exit(0)
    if (wanted) return wanted()
    // A process that ran for a while is restarted at once; one that keeps crashing waits longer each time.
    if (lived > 60_000) backoffMs = 1000
    schedule(backoffMs)
    backoffMs = Math.min(backoffMs * 2, 30_000)
  })
}

function schedule(delay) {
  if (restartTimer || shuttingDown) return
  note(`next start in ${Math.round(delay / 1000)}s`)
  restartTimer = setTimeout(start, delay)
}

/** Stops the running process (TERM, then KILL after 8 s) and starts it again. */
function restart(reason) {
  if (shuttingDown) return
  note(`restart: ${reason}`)
  backoffMs = 1000
  if (!child) { clearTimeout(restartTimer); restartTimer = null; return start() }
  if (stopping) return
  const current = child
  stopping = () => start()
  current.kill('SIGTERM')
  const timer = setTimeout(() => { if (child === current) { note('did not stop in 8s, killing'); current.kill('SIGKILL') } }, 8000)
  current.once('exit', () => clearTimeout(timer))
}

// Code changes: restart once the edits settle, so a burst of saves causes one restart.
let changeTimer = null
for (const path of service.watch) {
  if (!existsSync(path)) continue
  const isDir = statSync(path).isDirectory()
  watch(path, { recursive: isDir }, (_event, file) => {
    const changed = isDir ? `${path}/${file ?? ''}` : path
    if (service.watchSkip?.test(changed) || !service.watchExt.test(changed)) return
    clearTimeout(changeTimer)
    changeTimer = setTimeout(() => restart(`changed ${changed.replace(`${root}/`, '')}`), 700)
  })
}

// Health: a process that is alive but no longer answers is restarted after three failed checks.
setInterval(async () => {
  if (!child || stopping || Date.now() - startedAt < 45_000) return
  try {
    const response = await fetch(service.health, { signal: AbortSignal.timeout(5000) })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    failedChecks = 0
  } catch (error) {
    failedChecks += 1
    note(`health check failed (${failedChecks}/3): ${error instanceof Error ? error.message : error}`)
    if (failedChecks >= 3) restart('health check')
  }
}, 15_000).unref()

function shutdown(signal) {
  if (shuttingDown) return
  shuttingDown = true
  note(`supervisor got ${signal}, stopping ${name}`)
  if (!child) return process.exit(0)
  child.kill('SIGTERM')
  setTimeout(() => { child?.kill('SIGKILL'); process.exit(0) }, 8000).unref()
}
process.on('SIGTERM', () => shutdown('SIGTERM'))
process.on('SIGINT', () => shutdown('SIGINT'))

start()
