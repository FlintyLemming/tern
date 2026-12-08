import { useQueryClient } from '@tanstack/react-query'
import { ArrowUp, Folder, FolderOpen, FolderPlus, HardDrive, House, Loader2, RefreshCw } from 'lucide-react'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiError } from '../api/client'
import { errorText } from '../api/errors'
import { qk, useBrowse, useCreateFolder, type BrowseSource } from '../api/queries'
import { cx } from '../lib/cx'
import { cleanPath, parentPath } from '../lib/paths'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { Input, type InputProps } from '../ui/Input'

// Where a picker opens when its field is empty. "" lets the server choose
// for tern's own file system (/share on a NAS, / in a container) and is
// the SSH user's home directory on a connection.
function startOf(src: BrowseSource): string {
  switch (src.kind) {
    case 'local':
      return ''
    case 'connection':
      return src.type === 'webdav' ? '/' : ''
    case 'snapshot':
      return src.start || '/'
  }
}

// Paths on tern's own file system and in snapshots are absolute; on a
// connection they may be relative to its starting point.
const absoluteOnly = (src: BrowseSource) => src.kind !== 'connection'

// normalize turns what the user typed into what the server is asked for,
// or null when it cannot be a path there.
function normalize(src: BrowseSource, typed: string): string | null {
  let p = typed.trim()
  if (src.kind === 'connection' && src.type === 'ssh') {
    if (p === '~') p = ''
    else if (p.startsWith('~/')) p = p.slice(2)
  }
  if (p === '') return startOf(src)
  if (absoluteOnly(src) && !p.startsWith('/')) return null
  return cleanPath(p)
}

function validateFolderName(raw: string): 'empty' | 'invalid' | null {
  const name = raw.trim()
  if (name === '') return 'empty'
  if (name === '.' || name === '..' || name.includes('/') || name.includes('\\') || /[\x00-\x1f\x7f]/.test(name)) {
    return 'invalid'
  }
  return null
}

export interface FolderPickerProps {
  source: BrowseSource
  initial: string // the field's value
  onPick: (path: string) => void
  onClose: () => void
}

// FolderPicker is a dialog for browsing and choosing a folder, with refresh
// and (for writable local/connection sources) creating new subfolders.
export function FolderPicker({ source, initial, onPick, onClose }: FolderPickerProps) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const [want, setWant] = useState(() => normalize(source, initial) ?? startOf(source))
  const [typed, setTyped] = useState<string>()
  const [typedBad, setTypedBad] = useState(false)
  const [creating, setCreating] = useState(false)
  const [folderName, setFolderName] = useState('')
  const [nameErr, setNameErr] = useState<'empty' | 'invalid' | null>(null)
  const createSessionRef = useRef(0)
  const createInputRef = useRef<HTMLInputElement>(null)
  const newFolderBtnRef = useRef<HTMLButtonElement>(null)
  const q = useBrowse(source, want)
  const createFolder = useCreateFolder(source)

  useEffect(() => {
    if (creating) createInputRef.current?.focus()
  }, [creating])

  const listing = q.isPlaceholderData ? undefined : q.data
  const shown = q.data?.path ?? want // the folder on screen, possibly the one before while loading
  const ssh = source.kind === 'connection' && source.type === 'ssh'
  const up = parentPath(shown)
  // The SSH home directory itself cannot be stored as a path (it is "").
  const pickable = listing !== undefined && !q.isError && !(ssh && listing.path === '')
  const canCreate = source.kind !== 'snapshot'
  const canCreateNow = canCreate && listing !== undefined && !q.isError && !q.isPlaceholderData

  const closeCreate = (restoreFocus = false) => {
    createSessionRef.current += 1
    setCreating(false)
    setFolderName('')
    setNameErr(null)
    createFolder.reset()
    if (restoreFocus) newFolderBtnRef.current?.focus()
  }

  const toggleCreate = () => {
    if (creating) {
      closeCreate()
    } else {
      createSessionRef.current += 1
      setCreating(true)
      setFolderName('')
      setNameErr(null)
      createFolder.reset()
    }
  }

  const go = (p: string) => {
    closeCreate()
    setTyped(undefined)
    setTypedBad(false)
    setWant(p)
  }
  const goTyped = () => {
    const p = normalize(source, typed ?? display(shown))
    if (p === null) return setTypedBad(true)
    go(p)
  }
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      goTyped()
    }
  }
  const submitCreate = () => {
    if (createFolder.isPending || !canCreateNow || !listing) return
    const err = validateFolderName(folderName)
    if (err) {
      setNameErr(err)
      createFolder.reset()
      return
    }
    setNameErr(null)
    const name = folderName.trim()
    const parent = listing.path
    const prevWant = want
    const seq = createSessionRef.current
    createFolder.mutate(
      { parent, name },
      {
        onSuccess: (res) => {
          if (prevWant !== parent) {
            void qc.invalidateQueries({ queryKey: qk.browse(source, prevWant), exact: true, refetchType: 'none' })
          }
          if (createSessionRef.current === seq) go(res.path)
        },
      },
    )
  }

  function display(p: string) {
    return ssh && p === '' ? '~' : p
  }

  const where =
    source.kind === 'local'
      ? t('browse.where_local')
      : source.kind === 'connection'
        ? t('browse.where_conn', { name: source.name })
        : t('browse.where_snapshot', { id: source.shortId })

  const detail = q.error instanceof ApiError && (q.error.code === 'unreachable' || q.error.code === 'unreadable') ? q.error.message : ''
  const errText = q.error instanceof ApiError && q.error.code === 'validation' ? t('browse.bad_path') : errorText(t, q.error)

  const createApiErr = createFolder.error
  const createErrDetail =
    createApiErr instanceof ApiError && (createApiErr.code === 'unreachable' || createApiErr.code === 'unreadable') ? createApiErr.message : ''
  const createErr =
    nameErr === 'empty'
      ? t('browse.name_required')
      : nameErr === 'invalid'
        ? t('browse.bad_name')
        : createApiErr
          ? createApiErr instanceof ApiError
            ? createApiErr.code === 'conflict'
              ? t('browse.folder_exists')
              : createApiErr.code === 'unreadable'
                ? t('browse.create_failed')
                : createApiErr.code === 'validation'
                  ? createApiErr.fields?.parent && !createApiErr.fields?.name
                    ? t('browse.bad_path')
                    : t('browse.bad_name')
                  : errorText(t, createApiErr)
            : errorText(t, createApiErr)
          : ''

  return (
    <Dialog
      open
      onOpenChange={(o) => (o ? undefined : onClose())}
      onEscapeKeyDown={(e) => {
        if (creating) {
          e.preventDefault()
          closeCreate(true)
        }
      }}
      wide
      title={t('browse.title')}
      description={where}
      footer={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button
            variant="primary"
            disabled={!pickable}
            onClick={() => {
              if (!listing) return
              onPick(listing.path)
              onClose()
            }}
          >
            {t('browse.choose')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-2">
          <Button size="icon" aria-label={t('browse.up')} title={t('browse.up')} disabled={up === null} onClick={() => up !== null && go(up)}>
            <ArrowUp aria-hidden className="size-4" />
          </Button>
          {ssh ? (
            <>
              <Button size="icon" aria-label={t('browse.home')} title={t('browse.home')} onClick={() => go('')}>
                <House aria-hidden className="size-4" />
              </Button>
              <Button size="icon" aria-label={t('browse.root')} title={t('browse.root')} onClick={() => go('/')} className="font-mono">
                /
              </Button>
            </>
          ) : null}
          <Input
            aria-label={t('browse.path')}
            aria-invalid={typedBad || undefined}
            value={typed ?? display(shown)}
            onChange={(e) => {
              setTyped(e.target.value)
              setTypedBad(false)
            }}
            onKeyDown={onKey}
            spellCheck={false}
            className="h-9 min-w-0 flex-1 font-mono"
          />
          <Button size="control" onClick={goTyped}>
            {t('browse.go')}
          </Button>
          <Button size="icon" aria-label={t('browse.refresh')} title={t('browse.refresh')} disabled={q.isFetching} onClick={() => void q.refetch()}>
            <RefreshCw aria-hidden className={cx('size-4', q.isFetching && 'animate-spin')} />
          </Button>
          {canCreate ? (
            <Button
              ref={newFolderBtnRef}
              size="icon"
              aria-label={t('browse.new_folder')}
              title={t('browse.new_folder')}
              aria-expanded={creating}
              disabled={!canCreateNow}
              onClick={toggleCreate}
              className="aria-expanded:border-primary aria-expanded:bg-canvas-soft aria-expanded:text-primary"
            >
              <FolderPlus aria-hidden className="size-4" />
            </Button>
          ) : null}
        </div>
        {typedBad ? (
          <p className="text-caption text-danger">{t('browse.bad_path')}</p>
        ) : (
          <p className="text-caption text-ink-muted">{t('browse.path_hint')}</p>
        )}
      </div>

      {creating ? (
        <div role="group" aria-label={t('browse.new_folder')} className="flex flex-col gap-1.5 rounded-md border border-hairline bg-canvas-soft p-2.5">
          <div className="flex items-center gap-2">
            <Input
              ref={createInputRef}
              autoFocus
              aria-label={t('browse.new_folder_name')}
              aria-invalid={Boolean(createErr) || undefined}
              placeholder={t('browse.new_folder_placeholder')}
              value={folderName}
              disabled={createFolder.isPending}
              onChange={(e) => {
                setFolderName(e.target.value)
                setNameErr(null)
                if (createFolder.isError) createFolder.reset()
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  e.stopPropagation()
                  submitCreate()
                } else if (e.key === 'Escape') {
                  e.preventDefault()
                  e.stopPropagation()
                  closeCreate(true)
                }
              }}
              spellCheck={false}
              className="h-9 min-w-0 flex-1"
            />
            <Button size="control" pending={createFolder.isPending} disabled={!canCreateNow} onClick={submitCreate}>
              {t('browse.create')}
            </Button>
            <Button size="control" onClick={() => closeCreate(true)}>
              {t('common.cancel')}
            </Button>
          </div>
          {createErr ? (
            <div role="alert" className="text-caption text-danger">
              <p>{createErr}</p>
              {createErrDetail ? <p className="mt-0.5 break-words text-ink-muted">{createErrDetail}</p> : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {listing?.missing ? <Banner tone="info">{t('browse.missing', { path: display(want) })}</Banner> : null}
      {q.isError ? (
        <Banner tone="danger" action={<Button onClick={() => void q.refetch()}>{t('common.retry')}</Button>}>
          <p>{errText}</p>
          {detail ? <p className="mt-1 text-caption break-words text-ink-muted">{detail}</p> : null}
        </Banner>
      ) : null}

      <div aria-busy={q.isFetching || undefined} className="relative min-h-40 rounded-md border border-hairline">
        {q.isFetching ? (
          <p role="status" className="flex items-center gap-2 px-3 py-2 text-caption text-ink-muted">
            <Loader2 aria-hidden className="size-4 animate-spin" />
            {t('browse.loading')}
          </p>
        ) : null}
        {q.data && !q.isError ? (
          q.data.entries.length === 0 ? (
            q.isFetching ? null : <p className="px-3 py-6 text-center text-caption text-ink-muted">{t('browse.empty')}</p>
          ) : (
            <div className={cx('max-h-[45vh] overflow-y-auto py-1', q.isPlaceholderData && 'opacity-50')}>
              <ul aria-label={t('browse.folders')}>
                {q.data.entries.map((e) => (
                  <li key={e.path}>
                    <button
                      type="button"
                      disabled={q.isPlaceholderData}
                      onClick={() => go(e.path)}
                      className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-body hover:bg-canvas-soft focus-visible:bg-canvas-soft focus-visible:outline-none"
                    >
                      <Folder aria-hidden className="size-4 shrink-0 text-ink-muted" />
                      <span className="min-w-0 flex-1 truncate">{e.name}</span>
                      {e.mount ? (
                        <span title={t('browse.mount_title')} className="inline-flex items-center gap-1 rounded-sm bg-canvas-soft px-1.5 text-caption text-ink-secondary">
                          <HardDrive aria-hidden className="size-3" />
                          {t('browse.mount')}
                        </span>
                      ) : null}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )
        ) : null}
      </div>
      {listing?.truncated ? <p className="text-caption text-ink-muted">{t('browse.truncated', { n: listing.entries.length })}</p> : null}
      {ssh && listing?.path === '' ? <p className="text-caption text-ink-muted">{t('browse.home_hint')}</p> : null}
    </Dialog>
  )
}

export interface PathInputProps extends Omit<InputProps, 'value' | 'onChange'> {
  value: string
  onChange: (path: string) => void
  // onPick receives a picked folder; it defaults to onChange.
  onPick?: (path: string) => void
  // source is where the picker looks; null while it cannot look yet (no
  // connection chosen), with unavailable saying why.
  source: BrowseSource | null
  unavailable?: string
}

// PathInput is a path field: type the path, or pick a folder.
export function PathInput({ value, onChange, onPick, source, unavailable, ...rest }: PathInputProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  return (
    <div className="flex items-center gap-2">
      <Input value={value} onChange={(e) => onChange(e.target.value)} spellCheck={false} {...rest} className={cx('h-9 min-w-0', rest.className)} />
      <Button
        size="icon"
        aria-label={t('browse.open')}
        title={source ? t('browse.open') : unavailable}
        disabled={!source}
        onClick={() => setOpen(true)}
        icon={<FolderOpen aria-hidden className="size-4" />}
      />
      {open && source ? <FolderPicker source={source} initial={value} onPick={onPick ?? onChange} onClose={() => setOpen(false)} /> : null}
    </div>
  )
}
