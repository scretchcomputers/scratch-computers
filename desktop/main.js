const { app, BrowserWindow, dialog } = require('electron')
const path = require('path')
const fs = require('fs')
const http = require('http')
const net = require('net')
const { spawn, execFile } = require('child_process')

const BACKEND_HOST = '127.0.0.1'
let backendPort = 8000

let mainWindow = null
let backendProcess = null
let localServer = null
let isQuitting = false

const gotTheLock = app.requestSingleInstanceLock()
if (!gotTheLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
}

function getFreePort(preferredPort = 8000) {
  return new Promise((resolve) => {
    const tester = net.createServer()
    tester.once('error', () => {
      const ephemeral = net.createServer()
      ephemeral.listen(0, BACKEND_HOST, () => {
        const assigned = ephemeral.address().port
        ephemeral.close(() => resolve(assigned))
      })
    })
    tester.once('listening', () => {
      tester.close(() => resolve(preferredPort))
    })
    tester.listen(preferredPort, BACKEND_HOST)
  })
}

function findPackagedBackendExe(backendDir) {
  const onedirDir = path.join(backendDir, 'dist', 'main')
  const candidates = [
    path.join(onedirDir, 'main.exe'),
    path.join(onedirDir, 'Scratch Computers.exe'),
    path.join(backendDir, 'dist', 'main.exe'),
  ]
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate
    }
  }
  if (fs.existsSync(onedirDir)) {
    const exeFile = fs.readdirSync(onedirDir).find((name) => name.toLowerCase().endsWith('.exe'))
    if (exeFile) {
      return path.join(onedirDir, exeFile)
    }
  }
  return path.join(onedirDir, 'main.exe')
}

function getPaths() {
  if (app.isPackaged) {
    const backendDir = path.join(process.resourcesPath, 'backend')
    const dataDir = path.join(app.getPath('userData'), 'data')
    return {
      backendDir,
      dataDir,
      backendExe: findPackagedBackendExe(backendDir),
      frontendDistDir: path.join(process.resourcesPath, 'frontend', 'dist'),
      pythonCandidates: [],
    }
  }

  const rootDir = path.resolve(__dirname, '..')
  const backendDir = path.join(rootDir, 'backend')
  return {
    backendDir,
    dataDir: backendDir,
    backendExe: path.join(backendDir, 'dist', 'main', 'main.exe'),
    frontendDistDir: path.join(rootDir, 'frontend', 'dist'),
    pythonCandidates: [
      path.join(rootDir, '.venv', 'Scripts', 'python.exe'),
      path.join(backendDir, 'venv', 'Scripts', 'python.exe'),
      'python',
    ],
  }
}

function resolvePythonExecutable(candidates) {
  for (const candidate of candidates) {
    if (candidate === 'python' || fs.existsSync(candidate)) {
      return candidate
    }
  }
  return 'python'
}

function appendLog(logPath, line) {
  try {
    fs.appendFileSync(logPath, `[${new Date().toISOString()}] ${line}`)
  } catch (err) {
    console.error('Failed to write backend log:', err)
  }
}

function startBackend(assignedPort) {
  const { backendDir, dataDir, backendExe, pythonCandidates } = getPaths()
  const logPath = path.join(app.getPath('userData'), 'backend.log')

  fs.mkdirSync(dataDir, { recursive: true })
  const workingDir = app.isPackaged ? dataDir : backendDir

  if (app.isPackaged && !fs.existsSync(backendExe)) {
    const msg = `Packaged backend executable not found at: ${backendExe}\n`
    appendLog(logPath, `[ERROR] ${msg}`)
    dialog.showErrorBox('Backend Executable Missing', msg)
    return
  }

  const useExe = app.isPackaged
  const command = useExe ? backendExe : resolvePythonExecutable(pythonCandidates)
  const args = useExe ? [] : ['main.py']

  const spawnEnv = {
    ...process.env,
    PYTHONUNBUFFERED: '1',
    BACKEND_PORT: String(assignedPort),
  }

  if (app.isPackaged) {
    const dbFilePath = path.join(dataDir, 'scretch_tech.db').replace(/\\/g, '/')
    const backupsDir = path.join(dataDir, 'backups')
    fs.mkdirSync(backupsDir, { recursive: true })
    fs.mkdirSync(path.join(dataDir, 'reports'), { recursive: true })

    spawnEnv.APP_NAME = 'Scratch Computers'
    spawnEnv.APP_ENV = 'production'
    spawnEnv.DEBUG = 'False'
    spawnEnv.DB_TYPE = 'sqlite'
    spawnEnv.DATABASE_URL = `sqlite:///${dbFilePath}`
    spawnEnv.BACKUP_DIR = backupsDir
  }

  appendLog(logPath, `Starting backend on port ${assignedPort}: ${command} ${args.join(' ')} (cwd=${workingDir})\n`)

  backendProcess = spawn(command, args, {
    cwd: workingDir,
    env: spawnEnv,
    windowsHide: true,
  })

  backendProcess.stdout.on('data', (data) => {
    const text = data.toString()
    process.stdout.write(`[Backend STDOUT] ${text}`)
    appendLog(logPath, `[STDOUT] ${text}`)
  })

  backendProcess.stderr.on('data', (data) => {
    const text = data.toString()
    process.stderr.write(`[Backend STDERR] ${text}`)
    appendLog(logPath, `[STDERR] ${text}`)
  })

  backendProcess.on('error', (err) => {
    const msg = `Failed to spawn backend: ${err.message}\n`
    console.error(msg)
    appendLog(logPath, `[ERROR] ${msg}`)
  })

  backendProcess.on('exit', (code, signal) => {
    const msg = `Backend exited (code=${code}, signal=${signal})\n`
    console.log(msg.trim())
    appendLog(logPath, `[EXIT] ${msg}`)
    backendProcess = null
    if (!isQuitting) {
      setTimeout(() => startBackend(backendPort), 2000)
    }
  })
}

function waitForBackend(port, timeoutMs = 45000) {
  const start = Date.now()
  return new Promise((resolve, reject) => {
    const check = () => {
      const req = http.get(
        { host: BACKEND_HOST, port, path: '/api/v1/health', timeout: 1000 },
        () => resolve()
      )
      req.on('error', () => {
        if (Date.now() - start >= timeoutMs) {
          reject(new Error(`Backend did not respond on port ${port} within ${timeoutMs}ms.`))
        } else {
          setTimeout(check, 400)
        }
      })
      req.on('timeout', () => req.destroy())
    }
    check()
  })
}

function proxyToBackend(req, res) {
  const options = {
    hostname: BACKEND_HOST,
    port: backendPort,
    path: req.url,
    method: req.method,
    headers: {
      ...req.headers,
      host: `${BACKEND_HOST}:${backendPort}`,
    },
  }

  const proxyReq = http.request(options, (proxyRes) => {
    const headers = { ...proxyRes.headers }
    const backendOrigin = `http://${BACKEND_HOST}:${backendPort}`
    if (headers.location && headers.location.startsWith(backendOrigin)) {
      headers.location = headers.location.slice(backendOrigin.length) || '/'
    }
    res.writeHead(proxyRes.statusCode || 500, headers)
    proxyRes.pipe(res, { end: true })
  })

  proxyReq.on('error', (err) => {
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ detail: `Backend proxy error: ${err.message}` }))
    }
  })

  req.pipe(proxyReq, { end: true })
}

function startLocalFrontendServer(frontendDistDir) {
  return new Promise((resolve, reject) => {
    localServer = http.createServer((req, res) => {
      const reqUrl = (req.url || '/').split('?')[0]

      if (
        reqUrl.startsWith('/api') ||
        reqUrl.startsWith('/uploads') ||
        reqUrl.startsWith('/docs') ||
        reqUrl === '/openapi.json'
      ) {
        proxyToBackend(req, res)
        return
      }

      const safePath = path.normalize(reqUrl === '/' ? '/index.html' : reqUrl).replace(/^(\.\.[/\\])+/, '')
      let filePath = path.join(frontendDistDir, safePath)

      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(frontendDistDir, 'index.html')
      }

      const ext = path.extname(filePath).toLowerCase()
      const contentType = MIME_TYPES[ext] || 'application/octet-stream'

      fs.readFile(filePath, (err, content) => {
        if (err) {
          res.writeHead(500, { 'Content-Type': 'text/plain' })
          res.end(`Failed to load ${filePath}: ${err.message}`)
          return
        }
        res.writeHead(200, { 'Content-Type': contentType })
        res.end(content)
      })
    })

    localServer.on('error', reject)
    localServer.listen(0, BACKEND_HOST, () => {
      resolve(localServer.address().port)
    })
  })
}

function stopBackend() {
  if (!backendProcess || !backendProcess.pid) return
  const pid = backendProcess.pid
  backendProcess = null

  if (process.platform === 'win32') {
    execFile('taskkill', ['/pid', String(pid), '/T', '/F'], () => {})
  } else {
    try {
      process.kill(pid, 'SIGTERM')
    } catch (_) {}
  }
}

async function createWindow() {
  const { frontendDistDir } = getPaths()
  const iconPath = path.join(__dirname, 'icon.ico')

  if (!fs.existsSync(path.join(frontendDistDir, 'index.html'))) {
    dialog.showErrorBox(
      'Frontend Build Missing',
      `Could not find built frontend at:\n${frontendDistDir}\n\nRun "npm run build" in frontend/ first.`
    )
    app.quit()
    return
  }

  backendPort = await getFreePort(8000)
  startBackend(backendPort)

  try {
    await waitForBackend(backendPort)
  } catch (err) {
    dialog.showErrorBox(
      'Backend Startup Failed',
      `${err.message}\n\nCheck logs at:\n${path.join(app.getPath('userData'), 'backend.log')}`
    )
  }

  const serverPort = await startLocalFrontendServer(frontendDistDir)

  const windowOptions = {
    width: 1366,
    height: 860,
    minWidth: 1024,
    minHeight: 700,
    title: 'Scratch Computers',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  }
  if (fs.existsSync(iconPath)) {
    windowOptions.icon = iconPath
  }

  mainWindow = new BrowserWindow(windowOptions)
  mainWindow.loadURL(`http://${BACKEND_HOST}:${serverPort}/`)

  mainWindow.on('closed', () => {
    mainWindow = null
  })
}

if (gotTheLock) {
  app.whenReady().then(createWindow)
}

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow()
  }
})

app.on('before-quit', () => {
  isQuitting = true
  stopBackend()
  if (localServer) {
    localServer.close()
    localServer = null
  }
})

app.on('window-all-closed', () => {
  isQuitting = true
  stopBackend()
  if (process.platform !== 'darwin') {
    app.quit()
  }
})