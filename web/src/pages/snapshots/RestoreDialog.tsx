import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { ApiError } from '../../api/client'
import { errorText, fieldCodes, fieldText } from '../../api/errors'
import { useRestore } from '../../api/queries'
import type { Snapshot } from '../../api/types'
import { PathInput } from '../../browse/FolderPicker'
import { shQuote } from '../../lib/recovery'
import { Banner } from '../../ui/Banner'
import { Button } from '../../ui/Button'
import { CodeBlock } from '../../ui/CodeBlock'
import { Dialog } from '../../ui/Dialog'
import { Field } from '../../ui/Field'

// restoreCommand is what restic would be run with — shown so the restore can
// be repeated by hand without tern.
export function restoreCommand(repository: string, snapshotId: string, subpath: string, target: string): string {
  const what = subpath ? `${snapshotId}:${subpath}` : snapshotId
  return `restic -r ${shQuote(repository)} restore ${shQuote(what)} --target ${target ? shQuote(target) : '…'}`
}

function omitKeys(obj: Record<string, string>, ...keys: string[]): Record<string, string> {
  if (!keys.some((k) => k in obj)) return obj
  const next = { ...obj }
  for (const k of keys) delete next[k]
  return next
}

export function RestoreDialog({ taskId, repository, snap, onClose }: { taskId: string; repository: string; snap: Snapshot | null; onClose: () => void }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const restore = useRestore()
  const [subpath, setSubpath] = useState('')
  const [target, setTarget] = useState('')
  const [required, setRequired] = useState(false)
  const [fields, setFields] = useState<Record<string, string>>({})
  const [generalError, setGeneralError] = useState<unknown>(null)
  const [shown, setShown] = useState<string>()
  if (snap && shown !== snap.id) {
    setShown(snap.id)
    setSubpath('')
    setTarget('')
    setRequired(false)
    setFields({})
    setGeneralError(null)
    restore.reset()
  }

  const onSubpathChange = (v: string) => {
    setSubpath(v)
    setFields((prev) => omitKeys(prev, 'subpath', 'snapshot_id'))
  }

  const onTargetChange = (v: string) => {
    setTarget(v)
    setRequired(false)
    setFields((prev) => omitKeys(prev, 'target_dir'))
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!snap || restore.isPending) return
    if (!target.trim()) {
      setRequired(true)
      setGeneralError(null)
      setFields((prev) => omitKeys(prev, 'target_dir'))
      return
    }
    setRequired(false)
    setFields({})
    setGeneralError(null)
    restore.mutate(
      { id: taskId, snapshot_id: snap.id, subpath: subpath.trim() || undefined, target_dir: target.trim() },
      {
        onSuccess: (r) => navigate(`/runs/${r.run_id}`),
        onError: (err) => {
          const f = fieldCodes(err)
          const code = err instanceof ApiError ? err.code : ''
          setFields(f)
          if (code !== 'validation' || Object.keys(f).length === 0) setGeneralError(err)
        },
      },
    )
  }

  return (
    <Dialog
      open={Boolean(snap)}
      onOpenChange={(o) => {
        if (!o) {
          setShown(undefined)
          setRequired(false)
          setFields({})
          setGeneralError(null)
          onClose()
        }
      }}
      wide
      title={t('snap.restore_title', { id: snap?.short_id })}
      description={t('snap.restore_desc')}
    >
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <Field label={t('snap.subpath')} hint={t('snap.subpath_hint')} error={fieldText(t, fields.subpath ?? fields.snapshot_id)}>
          <PathInput
            value={subpath}
            onChange={onSubpathChange}
            // "/" is the whole snapshot, which is what an empty subpath says
            onPick={(p) => onSubpathChange(p === '/' ? '' : p)}
            source={
              snap ? { kind: 'snapshot', taskId, snapshotId: snap.id, shortId: snap.short_id, start: snap.paths.length === 1 ? snap.paths[0] : '/' } : null
            }
          />
        </Field>
        <Field label={t('snap.target')} error={required ? t('v.required') : fieldText(t, fields.target_dir)}>
          <PathInput value={target} onChange={onTargetChange} source={{ kind: 'local' }} placeholder={`/targets/restore-${snap?.short_id ?? ''}`} />
        </Field>
        <div className="flex flex-col gap-1">
          <p className="text-eyebrow text-ink-secondary">{t('snap.command')}</p>
          <CodeBlock text={restoreCommand(repository, snap?.id ?? '', subpath.trim(), target.trim())} copyable />
        </div>
        {generalError ? <Banner tone="danger">{errorText(t, generalError)}</Banner> : null}
        <div className="flex justify-end">
          <Button variant="primary" type="submit" pending={restore.isPending}>
            {t('snap.start')}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
