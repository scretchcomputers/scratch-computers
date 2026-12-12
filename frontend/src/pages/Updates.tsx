import { useEffect, useState } from 'react'
import {
  Sparkles, RefreshCw, Download, CheckCircle2, AlertCircle,
  ExternalLink, Rocket, ShieldCheck, Tag
} from 'lucide-react'
import api from '../lib/api'
import { Card, CardHeader, CardTitle, CardContent } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { Input } from '../components/ui/Input'

interface ReleaseNote {
  version: string
  tag_name: string
  name: string
  published_at: string
  is_current?: boolean
  highlights: string[]
  download_url?: string
  asset_name?: string | null
  asset_size_bytes?: number
  html_url?: string
}

interface UpdateCheckResponse {
  current_version: string
  github_repo: string
  last_checked_at?: string | null
  update_available: boolean
  latest_release: ReleaseNote
  releases: ReleaseNote[]
  remote_error?: string | null
}

function formatMB(bytes?: number): string {
  if (!bytes || bytes <= 0) return ''
  return `(${(bytes / (1024 * 1024)).toFixed(1)} MB)`
}

export function Updates() {
  const [data, setData] = useState<UpdateCheckResponse | null>(null)
  const [repoInput, setRepoInput] = useState('')
  const [checking, setChecking] = useState(true)
  const [installing, setInstalling] = useState(false)
  const [statusMsg, setStatusMsg] = useState<string | null>(null)

  const checkUpdates = async (customRepo?: string) => {
    try {
      setChecking(true)
      setStatusMsg(null)
      const params = customRepo !== undefined ? `?github_repo=${encodeURIComponent(customRepo)}` : ''
      const res = await api.get(`/settings/updates/check${params}`)
      setData(res.data)
      if (customRepo === undefined) {
        setRepoInput(res.data?.github_repo || '')
      }
    } catch (err: any) {
      setStatusMsg(err.response?.data?.detail || 'Failed to check for updates')
    } finally {
      setChecking(false)
    }
  }

  useEffect(() => {
    checkUpdates()
  }, [])

  const handleInstallUpdate = async (rel: ReleaseNote) => {
    if (!rel.download_url) return
    if (!rel.asset_name || !rel.asset_name.toLowerCase().endsWith('.exe')) {
      window.open(rel.download_url, '_blank', 'noreferrer')
      return
    }
    try {
      setInstalling(true)
      setStatusMsg(null)
      const res = await api.post('/settings/updates/install', {
        download_url: rel.download_url,
        asset_name: rel.asset_name,
      })
      setStatusMsg(res.data?.message || 'Installer launched!')
    } catch (err: any) {
      alert(err.response?.data?.detail || 'Failed to download update')
    } finally {
      setInstalling(false)
    }
  }

  return (
    <div className="space-y-6 max-w-4xl mx-auto pb-12">
      {/* Header Banner */}
      <div className="rounded-2xl bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900 text-white p-6 shadow-lg border border-indigo-500/20">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-indigo-500/20 border border-indigo-400/30 text-indigo-200 text-xs font-medium">
              <Sparkles className="w-3.5 h-3.5" />
              Software Updates &amp; Changelog
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold">
              Scratch Computers v{data?.current_version || '1.0.0'}
            </h1>
            <p className="text-sm text-slate-300">
              {data?.last_checked_at
                ? `Last checked: ${new Date(data.last_checked_at).toLocaleString('en-IN')}`
                : 'Your invoices, catalog, and settings in AppData are preserved automatically during upgrades.'}
            </p>
          </div>

          <Button onClick={() => checkUpdates(repoInput)} disabled={checking}>
            <RefreshCw className={`w-4 h-4 mr-2 ${checking ? 'animate-spin' : ''}`} />
            {checking ? 'Checking...' : 'Check for Updates'}
          </Button>
        </div>
      </div>

      {statusMsg && (
        <div className="flex items-center gap-2 p-3 rounded-lg bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-sm">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{statusMsg}</span>
        </div>
      )}

      {data?.remote_error && (
        <div className="flex items-center gap-2 p-3 rounded-lg bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300 text-sm">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{data.remote_error}</span>
        </div>
      )}

      {/* Update Status Card */}
      {data && (
        <Card className={data.update_available ? 'border-emerald-400 dark:border-emerald-700' : ''}>
          <CardContent className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className={`p-2.5 rounded-xl shrink-0 ${
                data.update_available
                  ? 'bg-emerald-100 dark:bg-emerald-900/40 text-emerald-600 dark:text-emerald-300'
                  : 'bg-primary-100 dark:bg-primary-900/40 text-primary-600 dark:text-primary-300'
              }`}>
                {data.update_available ? <Rocket className="w-6 h-6" /> : <ShieldCheck className="w-6 h-6" />}
              </div>
              <div>
                <h3 className="text-base font-bold text-gray-900 dark:text-white">
                  {data.update_available
                    ? `New Version Available: ${data.latest_release.tag_name}`
                    : 'You are on the latest version'}
                </h3>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                  {data.update_available
                    ? `${data.latest_release.name} ${formatMB(data.latest_release.asset_size_bytes)}`
                    : `Installed version v${data.current_version} is up to date.`}
                </p>
              </div>
            </div>

            {data.update_available && data.latest_release.download_url && (
              <Button
                onClick={() => handleInstallUpdate(data.latest_release)}
                disabled={installing}
                className="bg-emerald-600 hover:bg-emerald-700 text-white shrink-0"
              >
                <Download className="w-4 h-4 mr-2" />
                {installing ? 'Downloading Installer...' : 'Download & Install Update'}
              </Button>
            )}
          </CardContent>
        </Card>
      )}

      {/* Free GitHub Releases Source Configuration */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Free Update Source (GitHub Releases)</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-xs text-gray-500 dark:text-gray-400">
            Publish your new <code>Scratch Computers Setup x.x.x.exe</code> under GitHub Releases (100% free) and enter <code>username/repository</code> below so every installed PC can check and install updates in one click.
          </p>
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="flex-1">
              <Input
                placeholder="e.g., adityakum8826/scratch-computers"
                value={repoInput}
                onChange={(e) => setRepoInput(e.target.value)}
              />
            </div>
            <Button variant="outline" onClick={() => checkUpdates(repoInput)} disabled={checking}>
              Save &amp; Check
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* What's New & Release Notes Timeline */}
      <div className="space-y-4">
        <h2 className="text-lg font-bold text-gray-900 dark:text-white">What&apos;s New &amp; Release Notes</h2>

        {(data?.releases || []).map((rel) => (
          <Card key={rel.tag_name}>
            <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div className="flex items-center gap-2.5 flex-wrap">
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-primary-100 text-primary-800 dark:bg-primary-900/40 dark:text-primary-300">
                  <Tag className="w-3 h-3" />
                  {rel.tag_name}
                </span>
                <CardTitle className="text-base">{rel.name}</CardTitle>
                {rel.is_current && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300">
                    Installed
                  </span>
                )}
              </div>
              <div className="flex items-center gap-3 text-xs text-gray-500 dark:text-gray-400">
                {rel.published_at && <span>Released: {rel.published_at}</span>}
                {rel.html_url && (
                  <a
                    href={rel.html_url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-primary-600 dark:text-primary-400 hover:underline"
                  >
                    GitHub <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            </CardHeader>
            <CardContent>
              <ul className="space-y-2 text-sm text-gray-700 dark:text-gray-300 list-disc pl-5">
                {rel.highlights.map((item, idx) => (
                  <li key={idx}>{item}</li>
                ))}
              </ul>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  )
}