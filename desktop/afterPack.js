const path = require('path')
const fs = require('fs')
const { execFileSync } = require('child_process')

function findRcedit() {
  const localAppData = process.env.LOCALAPPDATA || ''
  const cacheRoot = path.join(localAppData, 'electron-builder', 'Cache', 'winCodeSign')
  if (!fs.existsSync(cacheRoot)) return null

  const entries = fs.readdirSync(cacheRoot, { withFileTypes: true })
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const candidate = path.join(cacheRoot, entry.name, 'rcedit-x64.exe')
    if (fs.existsSync(candidate)) {
      return candidate
    }
  }
  return null
}

module.exports = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') return

  const productFilename = context.packager.appInfo.productFilename
  const exePath = path.join(context.appOutDir, `${productFilename}.exe`)
  const iconPath = path.join(__dirname, 'icon.ico')
  const rceditPath = findRcedit()

  if (!fs.existsSync(exePath) || !fs.existsSync(iconPath)) {
    console.warn('[afterPack] Skipped icon patch: missing exe or icon.ico')
    return
  }

  if (!rceditPath) {
    console.warn('[afterPack] rcedit-x64.exe not found in electron-builder cache')
    return
  }

  console.log(`[afterPack] Embedding icon.ico into ${exePath}`)
  execFileSync(rceditPath, [
    exePath,
    '--set-icon', iconPath,
    '--set-version-string', 'ProductName', 'Scratch Computers',
    '--set-version-string', 'FileDescription', 'Scratch Computers Business Management System',
    '--set-version-string', 'CompanyName', 'Scratch Computers',
  ])
}