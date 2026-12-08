import { screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { Route } from 'react-router'
import { afterEach } from 'vitest'
import type { BrowseSource } from '../api/queries'
import type { FolderListing } from '../api/types'
import { fakeFetch, type Call, type Reply } from '../test/fetch'
import { renderRoutes } from '../test/render'
import { Field } from '../ui/Field'
import { PathInput } from './FolderPicker'

afterEach(() => vi.unstubAllGlobals())

const listing = (path: string, names: string[], over: Partial<FolderListing> = {}): FolderListing => ({
  path,
  missing: false,
  truncated: false,
  entries: names.map((n) => ({ name: n, path: path === '' ? n : path === '/' ? `/${n}` : `${path}/${n}`, mount: false })),
  ...over,
})

// byPath answers a browse request from a table keyed by its path parameter.
const byPath =
  (table: Record<string, FolderListing | { status: number; body: unknown }>): Reply =>
  (c: Call) => {
    const p = new URL(c.url, 'http://x').searchParams.get('path') ?? ''
    const r = table[p]
    if (!r) return { status: 500, body: { error: { code: 'internal', message: `no listing for ${p}` } } }
    return 'status' in r && 'body' in r ? r : { body: r }
  }

function Harness({ source, initial = '' }: { source: BrowseSource | null; initial?: string }) {
  const [v, setV] = useState(initial)
  return (
    <Field label="目录">
      <PathInput value={v} onChange={setV} source={source} unavailable="先选择连接" />
    </Field>
  )
}

function renderPicker(source: BrowseSource | null, routes: Record<string, Reply | Reply[]>, initial = '') {
  const f = fakeFetch(routes)
  const r = renderRoutes(<Route path="*" element={<Harness source={source} initial={initial} />} />)
  return { f, ...r }
}

const pathsAsked = (f: ReturnType<typeof fakeFetch>, path: string) =>
  f.of('GET', path).map((c) => new URL(c.url, 'http://x').searchParams.get('path') ?? '')

it('local: opens at the start, walks into a folder and fills the field', async () => {
  const { f, user } = renderPicker(
    { kind: 'local' },
    {
      'GET /api/v1/browse': byPath({
        '': listing('/share', ['CACHEDEV1_DATA', 'Public']),
        '/share/Public': listing('/share/Public', ['photos']),
      }),
    },
  )
  await user.click(screen.getByRole('button', { name: '浏览文件夹' }))
  const dialog = await screen.findByRole('dialog', { name: '选择文件夹' })
  await user.click(await within(dialog).findByRole('button', { name: 'Public' }))
  await within(dialog).findByRole('button', { name: 'photos' })
  expect(within(dialog).getByLabelText('路径')).toHaveValue('/share/Public')
  await user.click(within(dialog).getByRole('button', { name: '选择此文件夹' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  expect(screen.getByLabelText('目录')).toHaveValue('/share/Public')
  expect(pathsAsked(f, '/api/v1/browse')).toEqual(['', '/share/Public'])
})

it('local: opens at the typed value, goes up and to a typed path', async () => {
  const { f, user } = renderPicker(
    { kind: 'local' },
    {
      'GET /api/v1/browse': byPath({
        '/data/docs': listing('/data/docs', ['2024']),
        '/data': listing('/data', ['docs', 'music']),
        '/srv/x': listing('/srv/x', []),
      }),
    },
    '/data/docs/',
  )
  await user.click(screen.getByRole('button', { name: '浏览文件夹' }))
  const dialog = await screen.findByRole('dialog')
  await within(dialog).findByRole('button', { name: '2024' })
  await user.click(within(dialog).getByRole('button', { name: '上一级' }))
  await within(dialog).findByRole('button', { name: 'music' })

  const bar = within(dialog).getByLabelText('路径')
  await user.clear(bar)
  await user.type(bar, 'relative{Enter}')
  expect(within(dialog).getByText('路径要以 / 开头')).toBeInTheDocument()
  await user.clear(bar)
  await user.type(bar, '/srv//x/{Enter}')
  expect(await within(dialog).findByText('这里没有子文件夹。')).toBeInTheDocument()
  expect(pathsAsked(f, '/api/v1/browse')).toEqual(['/data/docs', '/data', '/srv/x'])
})

it('says when the folder asked for does not exist, and marks mount points', async () => {
  const { user } = renderPicker(
    { kind: 'local' },
    {
      'GET /api/v1/browse': byPath({
        '/data/new/sub': {
          ...listing('/data', []),
          missing: true,
          entries: [
            { name: 'docs', path: '/data/docs', mount: false },
            { name: 'usb', path: '/data/usb', mount: true },
          ],
        },
      }),
    },
    '/data/new/sub',
  )
  await user.click(screen.getByRole('button', { name: '浏览文件夹' }))
  const dialog = await screen.findByRole('dialog')
  expect(await within(dialog).findByText('/data/new/sub 不存在，显示的是最近的上级文件夹。')).toBeInTheDocument()
  expect(within(dialog).getByLabelText('路径')).toHaveValue('/data')
  expect(within(within(dialog).getByRole('button', { name: /usb/ })).getByText('卷')).toBeInTheDocument()
  expect(within(within(dialog).getByRole('button', { name: 'docs' })).queryByText('卷')).not.toBeInTheDocument()
})

it('shows why a remote end cannot be listed, and retries', async () => {
  const fail = { status: 502, body: { error: { code: 'unreachable', message: 'rclone lsjson failed (exit 1): connection refused' } } }
  const { user } = renderPicker(
    { kind: 'connection', id: 'c1', type: 'ssh', name: 'nas2' },
    { 'GET /api/v1/connections/c1/browse': [fail, { body: listing('', ['backup']) }] },
  )
  await user.click(screen.getByRole('button', { name: '浏览文件夹' }))
  const dialog = await screen.findByRole('dialog', { name: '选择文件夹' })
  expect(within(dialog).getByText('nas2 上的文件夹')).toBeInTheDocument()
  const alert = await within(dialog).findByRole('alert')
  expect(alert).toHaveTextContent('连不上对端')
  expect(alert).toHaveTextContent('connection refused')
  expect(within(dialog).getByRole('button', { name: '选择此文件夹' })).toBeDisabled()
  await user.click(within(alert).getByRole('button', { name: '重试' }))
  await within(dialog).findByRole('button', { name: 'backup' })
  expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument()
})

it('ssh: home is ~ and cannot be chosen itself; ~/ and / shortcuts work', async () => {
  const { f, user } = renderPicker(
    { kind: 'connection', id: 'c1', type: 'ssh', name: 'nas2' },
    {
      'GET /api/v1/connections/c1/browse': byPath({
        '': listing('', ['backup']),
        backup: listing('backup', ['docs']),
        '/': listing('/', ['srv']),
      }),
    },
  )
  await user.click(screen.getByRole('button', { name: '浏览文件夹' }))
  const dialog = await screen.findByRole('dialog')
  await within(dialog).findByRole('button', { name: 'backup' })
  expect(within(dialog).getByLabelText('路径')).toHaveValue('~')
  expect(within(dialog).getByRole('button', { name: '选择此文件夹' })).toBeDisabled()
  expect(within(dialog).getByText('主目录本身不能选，请进入一个子文件夹。')).toBeInTheDocument()
  expect(within(dialog).getByRole('button', { name: '上一级' })).toBeDisabled()

  await user.click(within(dialog).getByRole('button', { name: '根目录' }))
  await within(dialog).findByRole('button', { name: 'srv' })
  const bar = within(dialog).getByLabelText('路径')
  await user.clear(bar)
  await user.type(bar, '~/backup{Enter}')
  await within(dialog).findByRole('button', { name: 'docs' })
  await user.click(within(dialog).getByRole('button', { name: '选择此文件夹' }))
  expect(screen.getByLabelText('目录')).toHaveValue('backup')
  expect(pathsAsked(f, '/api/v1/connections/c1/browse')).toEqual(['', '/', 'backup'])
})

it('webdav starts at / and keeps paths absolute', async () => {
  const { user } = renderPicker(
    { kind: 'connection', id: 'c2', type: 'webdav', name: 'dav' },
    {
      'GET /api/v1/connections/c2/browse': byPath({
        '/': listing('/', ['Photos']),
        '/Photos': listing('/Photos', []),
      }),
    },
  )
  await user.click(screen.getByRole('button', { name: '浏览文件夹' }))
  const dialog = await screen.findByRole('dialog')
  expect(within(dialog).queryByRole('button', { name: '主目录' })).not.toBeInTheDocument()
  await user.click(await within(dialog).findByRole('button', { name: 'Photos' }))
  await within(dialog).findByText('这里没有子文件夹。')
  await user.click(within(dialog).getByRole('button', { name: '选择此文件夹' }))
  expect(screen.getByLabelText('目录')).toHaveValue('/Photos')
})

it('cannot browse before there is somewhere to look', () => {
  renderPicker(null, {})
  const button = screen.getByRole('button', { name: '浏览文件夹' })
  expect(button).toBeDisabled()
  expect(button).toHaveAttribute('title', '先选择连接')
})

it('cancel leaves the field as it was', async () => {
  const { user } = renderPicker({ kind: 'local' }, { 'GET /api/v1/browse': { body: listing('/', ['data']) } }, '/typed')
  await user.click(screen.getByRole('button', { name: '浏览文件夹' }))
  const dialog = await screen.findByRole('dialog')
  await user.click(await within(dialog).findByRole('button', { name: 'data' }))
  await user.click(within(dialog).getByRole('button', { name: '取消' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  expect(screen.getByLabelText('目录')).toHaveValue('/typed')
})

it('refresh: refetches current listing, spins and disables while fetching', async () => {
  let resolveSecond!: (r: { body: FolderListing }) => void
  const second = new Promise<{ body: FolderListing }>((res) => {
    resolveSecond = res
  })
  const { f, user } = renderPicker(
    { kind: 'local' },
    {
      'GET /api/v1/browse': [{ body: listing('/share', ['Public']) }, () => second],
    },
    '/share',
  )
  await user.click(screen.getByRole('button', { name: '浏览文件夹' }))
  const dialog = await screen.findByRole('dialog')
  await within(dialog).findByRole('button', { name: 'Public' })

  const refresh = within(dialog).getByRole('button', { name: '刷新' })
  expect(refresh).toHaveAttribute('title', '刷新')
  expect(refresh).toBeEnabled()

  await user.click(refresh)
  await waitFor(() => expect(refresh).toBeDisabled())
  expect(refresh.querySelector('svg')).toHaveClass('animate-spin')

  resolveSecond({ body: listing('/share', ['Public', 'Photos']) })
  await within(dialog).findByRole('button', { name: 'Photos' })
  await waitFor(() => expect(refresh).toBeEnabled())
  expect(refresh.querySelector('svg')).not.toHaveClass('animate-spin')
  expect(pathsAsked(f, '/api/v1/browse')).toEqual(['/share', '/share'])
})

it('create folder: toggles inline bar, Escape closes only the bar, navigation resets it', async () => {
  const { user } = renderPicker(
    { kind: 'local' },
    {
      'GET /api/v1/browse': byPath({
        '/share': listing('/share', ['Public']),
        '/share/Public': listing('/share/Public', []),
      }),
    },
    '/share',
  )
  await user.click(screen.getByRole('button', { name: '浏览文件夹' }))
  const dialog = await screen.findByRole('dialog')
  await within(dialog).findByRole('button', { name: 'Public' })

  const newBtn = within(dialog).getByRole('button', { name: '新建文件夹' })
  await user.click(newBtn)
  const bar = within(dialog).getByRole('group', { name: '新建文件夹' })
  const nameInput = within(bar).getByLabelText('文件夹名称')
  expect(nameInput).toHaveFocus()

  // Escape closes ONLY the inline create bar, keeping the dialog open
  await user.type(nameInput, 'draft')
  await user.keyboard('{Escape}')
  expect(within(dialog).queryByRole('group', { name: '新建文件夹' })).not.toBeInTheDocument()
  expect(screen.getByRole('dialog')).toBeInTheDocument()

  // Reopen and cancel via Cancel button
  await user.click(newBtn)
  const bar2 = within(dialog).getByRole('group', { name: '新建文件夹' })
  expect(within(bar2).getByLabelText('文件夹名称')).toHaveValue('')
  await user.click(within(bar2).getByRole('button', { name: '取消' }))
  expect(within(dialog).queryByRole('group', { name: '新建文件夹' })).not.toBeInTheDocument()
  expect(screen.getByRole('dialog')).toBeInTheDocument()

  // Open create bar, then navigate into a subfolder -> bar closes and resets
  await user.click(newBtn)
  await user.type(within(dialog).getByLabelText('文件夹名称'), 'temp')
  await user.click(within(dialog).getByRole('button', { name: 'Public' }))
  await within(dialog).findByText('这里没有子文件夹。')
  expect(within(dialog).queryByRole('group', { name: '新建文件夹' })).not.toBeInTheDocument()

  // Escape when create bar is closed closes the dialog normally
  await user.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
})

it('create folder: validates empty and illegal names on the client', async () => {
  const { f, user } = renderPicker(
    { kind: 'local' },
    { 'GET /api/v1/browse': byPath({ '/share': listing('/share', []) }) },
    '/share',
  )
  await user.click(screen.getByRole('button', { name: '浏览文件夹' }))
  const dialog = await screen.findByRole('dialog')
  await within(dialog).findByText('这里没有子文件夹。')

  await user.click(within(dialog).getByRole('button', { name: '新建文件夹' }))
  const bar = within(dialog).getByRole('group', { name: '新建文件夹' })
  const input = within(bar).getByLabelText('文件夹名称')

  await user.click(within(bar).getByRole('button', { name: '创建' }))
  expect(within(bar).getByRole('alert')).toHaveTextContent('请输入文件夹名称')
  expect(input).toHaveAttribute('aria-invalid', 'true')

  for (const bad of ['   ', '.', '..', 'a/b', 'a\\b']) {
    await user.clear(input)
    await user.type(input, `${bad}{Enter}`)
    expect(within(bar).getByRole('alert')).toBeInTheDocument()
    expect(input).toHaveAttribute('aria-invalid', 'true')
  }
  expect(f.of('POST', '/api/v1/browse/mkdir')).toHaveLength(0)
})

it('local create folder: creates, navigates into it, invalidates parent cache on going up', async () => {
  let shareEntries = ['Public']
  const { f, user } = renderPicker(
    { kind: 'local' },
    {
      'GET /api/v1/browse': (c) => {
        const p = new URL(c.url, 'http://x').searchParams.get('path') ?? ''
        if (p === '/share') return { body: listing('/share', shareEntries) }
        if (p === '/share/backups') return { body: listing('/share/backups', []) }
        return { status: 500, body: { error: { code: 'internal', message: `unexpected ${p}` } } }
      },
      'POST /api/v1/browse/mkdir': (c) => {
        const b = c.body as { parent: string; name: string }
        shareEntries = [...shareEntries, b.name]
        return { status: 201, body: { name: b.name, path: `${b.parent}/${b.name}` } }
      },
    },
    '/share',
  )
  await user.click(screen.getByRole('button', { name: '浏览文件夹' }))
  const dialog = await screen.findByRole('dialog')
  await within(dialog).findByRole('button', { name: 'Public' })

  await user.click(within(dialog).getByRole('button', { name: '新建文件夹' }))
  const input = within(dialog).getByLabelText('文件夹名称')
  await user.type(input, '  backups  {Enter}')

  // Navigates into the newly created folder and closes the create bar
  await within(dialog).findByText('这里没有子文件夹。')
  expect(within(dialog).getByLabelText('路径')).toHaveValue('/share/backups')
  expect(within(dialog).queryByRole('group', { name: '新建文件夹' })).not.toBeInTheDocument()
  expect(f.of('POST', '/api/v1/browse/mkdir').map((c) => c.body)).toEqual([{ parent: '/share', name: 'backups' }])

  // Navigating up refetches /share (cache was invalidated) and shows the new folder
  await user.click(within(dialog).getByRole('button', { name: '上一级' }))
  await within(dialog).findByRole('button', { name: 'backups' })
  expect(pathsAsked(f, '/api/v1/browse')).toEqual(['/share', '/share/backups', '/share'])
})

it('ssh create folder: enabled at SSH home "" and navigates into the created folder', async () => {
  const { f, user } = renderPicker(
    { kind: 'connection', id: 'c1', type: 'ssh', name: 'hf-qts' },
    {
      'GET /api/v1/connections/c1/browse': byPath({
        '': listing('', ['existing']),
        restic: listing('restic', []),
      }),
      'POST /api/v1/connections/c1/browse/mkdir': { status: 201, body: { name: 'restic', path: 'restic' } },
    },
  )
  await user.click(screen.getByRole('button', { name: '浏览文件夹' }))
  const dialog = await screen.findByRole('dialog')
  await within(dialog).findByRole('button', { name: 'existing' })

  // At SSH home, choosing home itself is disabled, but creating a subfolder IS enabled
  expect(within(dialog).getByRole('button', { name: '选择此文件夹' })).toBeDisabled()
  const newBtn = within(dialog).getByRole('button', { name: '新建文件夹' })
  expect(newBtn).toBeEnabled()

  await user.click(newBtn)
  await user.type(within(dialog).getByLabelText('文件夹名称'), 'restic')
  await user.click(within(dialog).getByRole('button', { name: '创建' }))

  await within(dialog).findByText('这里没有子文件夹。')
  expect(within(dialog).getByLabelText('路径')).toHaveValue('restic')
  expect(within(dialog).getByRole('button', { name: '选择此文件夹' })).toBeEnabled()
  expect(f.of('POST', '/api/v1/connections/c1/browse/mkdir').map((c) => c.body)).toEqual([{ parent: '', name: 'restic' }])
})

it('create folder: shows API 409 conflict and unreachable/unreadable detail while keeping input', async () => {
  const { user } = renderPicker(
    { kind: 'connection', id: 'c1', type: 'ssh', name: 'hf-qts' },
    {
      'GET /api/v1/connections/c1/browse': byPath({
        '/share/homes/restic': listing('/share/homes/restic', ['old']),
      }),
      'POST /api/v1/connections/c1/browse/mkdir': [
        { status: 409, body: { error: { code: 'conflict', message: 'the folder already exists' } } },
        { status: 502, body: { error: { code: 'unreachable', message: 'rclone mkdir failed: permission denied' } } },
      ],
    },
    '/share/homes/restic',
  )
  await user.click(screen.getByRole('button', { name: '浏览文件夹' }))
  const dialog = await screen.findByRole('dialog')
  await within(dialog).findByRole('button', { name: 'old' })

  await user.click(within(dialog).getByRole('button', { name: '新建文件夹' }))
  const bar = within(dialog).getByRole('group', { name: '新建文件夹' })
  const input = within(bar).getByLabelText('文件夹名称')
  await user.type(input, 'old{Enter}')

  const alert = await within(bar).findByRole('alert')
  expect(alert).toHaveTextContent('已存在同名文件夹')
  expect(input).toHaveValue('old')

  // Editing clears the error; submitting again surfaces unreachable with server detail
  await user.clear(input)
  expect(within(bar).queryByRole('alert')).not.toBeInTheDocument()
  await user.type(input, 'fresh{Enter}')
  const alert2 = await within(bar).findByRole('alert')
  expect(alert2).toHaveTextContent('连不上对端')
  expect(alert2).toHaveTextContent('permission denied')
  expect(input).toHaveValue('fresh')
})

it('create folder: shows pending spinner while in flight, handles unreadable/vault_locked, and sends resolved parent on local start', async () => {
  let resolveMkdir!: (r: { status: number; body: unknown }) => void
  const pendingMkdir = new Promise<{ status: number; body: unknown }>((res) => {
    resolveMkdir = res
  })
  const { f, user } = renderPicker(
    { kind: 'local' },
    {
      'GET /api/v1/browse': byPath({
        '': listing('/share', ['Public']),
        '/share/nested': listing('/share/nested', []),
      }),
      'POST /api/v1/browse/mkdir': [
        { status: 400, body: { error: { code: 'unreadable', message: 'read-only filesystem' } } },
        { status: 503, body: { error: { code: 'vault_locked', message: 'vault locked' } } },
        () => pendingMkdir,
      ],
    },
  )
  await user.click(screen.getByRole('button', { name: '浏览文件夹' }))
  const dialog = await screen.findByRole('dialog')
  await within(dialog).findByRole('button', { name: 'Public' })

  await user.click(within(dialog).getByRole('button', { name: '新建文件夹' }))
  const bar = within(dialog).getByRole('group', { name: '新建文件夹' })
  const input = within(bar).getByLabelText('文件夹名称')
  const submitBtn = within(bar).getByRole('button', { name: '创建' })

  await user.type(input, 'nested')
  await user.click(submitBtn)
  const alert1 = await within(bar).findByRole('alert')
  expect(alert1).toHaveTextContent('无法创建文件夹')
  expect(alert1).toHaveTextContent('read-only filesystem')

  await user.click(submitBtn)
  const alert2 = await within(bar).findByRole('alert')
  expect(alert2).toHaveTextContent('保险箱已锁定，请先解锁')

  // Third click stays in flight: shows pending state and blocks duplicate submits
  await user.click(submitBtn)
  await waitFor(() => expect(submitBtn).toHaveAttribute('aria-busy', 'true'))
  expect(submitBtn).toBeDisabled()
  expect(input).toBeDisabled()
  await user.click(submitBtn)

  resolveMkdir({ status: 201, body: { name: 'nested', path: '/share/nested' } })
  await within(dialog).findByText('这里没有子文件夹。')
  expect(within(dialog).getByLabelText('路径')).toHaveValue('/share/nested')
  // Always sent resolved listing.path ("/share"), never ""
  expect(f.of('POST', '/api/v1/browse/mkdir').map((c) => c.body)).toEqual([
    { parent: '/share', name: 'nested' },
    { parent: '/share', name: 'nested' },
    { parent: '/share', name: 'nested' },
  ])
})

it('create folder: disabled when listing errored; hidden on snapshots while refresh stays available', async () => {
  const { user: userErr } = renderPicker(
    { kind: 'local' },
    { 'GET /api/v1/browse': { status: 400, body: { error: { code: 'unreadable', message: 'permission denied' } } } },
    '/root',
  )
  await userErr.click(screen.getByRole('button', { name: '浏览文件夹' }))
  const errDialog = await screen.findByRole('dialog')
  await within(errDialog).findByRole('alert')
  expect(within(errDialog).getByRole('button', { name: '新建文件夹' })).toBeDisabled()
  expect(within(errDialog).getByRole('button', { name: '刷新' })).toBeEnabled()
  await userErr.click(within(errDialog).getByRole('button', { name: '取消' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

  const { f, user: userSnap } = renderPicker(
    { kind: 'snapshot', taskId: 't1', snapshotId: 'snap1', shortId: 'abcd1234', start: '/data' },
    { 'GET /api/v1/tasks/t1/snapshots/snap1/browse': { body: listing('/data', ['docs']) } },
  )
  await userSnap.click(screen.getAllByRole('button', { name: '浏览文件夹' })[1])
  const snapDialog = await screen.findByRole('dialog')
  await within(snapDialog).findByRole('button', { name: 'docs' })
  expect(within(snapDialog).queryByRole('button', { name: '新建文件夹' })).not.toBeInTheDocument()
  const refresh = within(snapDialog).getByRole('button', { name: '刷新' })
  await userSnap.click(refresh)
  await waitFor(() => expect(f.of('GET', '/api/v1/tasks/t1/snapshots/snap1/browse')).toHaveLength(2))
})

it('toolbar and PathInput controls share uniform height and square icon sizing without conflicting padding', async () => {
  const { user } = renderPicker(
    { kind: 'connection', id: 'c1', type: 'ssh', name: 'hf-qts' },
    { 'GET /api/v1/connections/c1/browse': byPath({ '/share/homes/restic': listing('/share/homes/restic', []) }) },
    '/share/homes/restic',
  )
  const trigger = screen.getByRole('button', { name: '浏览文件夹' })
  const fieldInput = screen.getByLabelText('目录')
  expect(fieldInput.className).toContain('h-9')
  expect(trigger.className).toContain('size-9')
  expect(trigger.className).not.toContain('px-[14px]')
  expect(trigger.className).not.toContain('py-1')

  await user.click(trigger)
  const dialog = await screen.findByRole('dialog')
  await within(dialog).findByText('这里没有子文件夹。')

  const iconButtons = ['上一级', '主目录', '根目录', '刷新', '新建文件夹'].map((name) => within(dialog).getByRole('button', { name }))
  for (const btn of iconButtons) {
    expect(btn.className, btn.getAttribute('aria-label') ?? '').toContain('size-9')
    expect(btn.className, btn.getAttribute('aria-label') ?? '').toContain('rounded-md')
    expect(btn.className, btn.getAttribute('aria-label') ?? '').toContain('shrink-0')
    expect(btn.className, btn.getAttribute('aria-label') ?? '').not.toContain('px-[14px]')
    expect(btn.className, btn.getAttribute('aria-label') ?? '').not.toContain('py-1')
  }

  expect(within(dialog).getByLabelText('路径').className).toContain('h-9')
  const goBtn = within(dialog).getByRole('button', { name: '前往' })
  expect(goBtn.className).toContain('h-9')
  expect(goBtn.className).not.toContain('py-1')

  await user.click(within(dialog).getByRole('button', { name: '新建文件夹' }))
  const bar = within(dialog).getByRole('group', { name: '新建文件夹' })
  expect(within(bar).getByLabelText('文件夹名称').className).toContain('h-9')
  expect(within(bar).getByRole('button', { name: '创建' }).className).toContain('h-9')
  expect(within(bar).getByRole('button', { name: '取消' }).className).toContain('h-9')
})
