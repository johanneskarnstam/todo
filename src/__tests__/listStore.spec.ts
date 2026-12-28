import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { Timestamp } from 'firebase/firestore'
import { DEFAULT_LIST_ID, useListStore } from '@/stores/listStore'

const firestoreMocks = vi.hoisted(() => ({
  collection: vi.fn(),
  deleteDoc: vi.fn(),
  doc: vi.fn(),
  getDocs: vi.fn(),
  getDocsFromCache: vi.fn(),
  serverTimestamp: vi.fn(() => 'server-timestamp'),
  setDoc: vi.fn(),
  updateDoc: vi.fn(),
}))

vi.mock('@/firebase', () => ({
  auth: { currentUser: { uid: 'user-1' } },
  db: {},
}))

vi.mock('firebase/firestore', async () => {
  const actual = await vi.importActual<typeof import('firebase/firestore')>('firebase/firestore')
  return { ...actual, ...firestoreMocks }
})

const snapshot = (documents: Array<{ id: string; data: () => Record<string, unknown> }>) => ({
  docs: documents,
})

describe('useListStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    firestoreMocks.collection.mockImplementation((...path: string[]) => ({ path }))
    firestoreMocks.doc.mockImplementation((...path: string[]) => ({ path }))
    firestoreMocks.getDocs.mockResolvedValue(snapshot([]))
    firestoreMocks.getDocsFromCache.mockResolvedValue(snapshot([]))
    firestoreMocks.setDoc.mockResolvedValue(undefined)
    firestoreMocks.updateDoc.mockResolvedValue(undefined)
    firestoreMocks.deleteDoc.mockResolvedValue(undefined)
  })

  it('loads folders and lists sorted by order', async () => {
    firestoreMocks.getDocs
      .mockResolvedValueOnce(
        snapshot([
          { id: 'folder-2', data: () => ({ name: 'Second', order: 2 }) },
          { id: 'folder-1', data: () => ({ name: 'First', order: 1 }) },
        ]),
      )
      .mockResolvedValueOnce(
        snapshot([
          {
            id: 'list-2',
            data: () => ({ name: 'Loose list', order: 2, icon: '☷', createdAt: Timestamp.now() }),
          },
          {
            id: 'list-1',
            data: () => ({ name: 'Nested list', folderId: 'folder-1', order: 1, icon: '☷', createdAt: Timestamp.now() }),
          },
        ]),
      )

    const store = useListStore()
    await store.fetchLists()

    expect(store.folders.map((folder) => folder.id)).toEqual(['folder-1', 'folder-2'])
    expect(store.lists.map((list) => list.id)).toEqual(['__default__', 'list-1', 'list-2'])
    expect(store.foldersWithLists[0].lists.map((list) => list.id)).toEqual(['list-1'])
    expect(store.ungroupedLists.map((list) => list.id)).toEqual(['__default__', 'list-2'])
    expect(store.selectedListId).toBe('__default__')
  })

  it('loads persisted settings for the default list', async () => {
    firestoreMocks.getDocs
      .mockResolvedValueOnce(snapshot([]))
      .mockResolvedValueOnce(snapshot([]))
      .mockResolvedValueOnce(snapshot([
        { id: 'default-list', data: () => ({ showCompletedTasks: false }) },
      ]))

    const store = useListStore()
    await store.fetchLists()

    expect(store.selectedList).toMatchObject({
      id: DEFAULT_LIST_ID,
      showCompletedTasks: false,
    })
  })

  it('always starts with Att göra even when an old default list is stored', async () => {
    vi.stubGlobal('localStorage', {
      getItem: vi.fn(() => 'list-1'),
      setItem: vi.fn(),
      removeItem: vi.fn(),
    })
    firestoreMocks.getDocs
      .mockResolvedValueOnce(snapshot([]))
      .mockResolvedValueOnce(snapshot([
        { id: 'list-1', data: () => ({ name: 'Other list', order: 1 }) },
      ]))

    const store = useListStore()
    await store.fetchLists()

    expect(store.selectedListId).toBe('__default__')
    expect(store.selectedList?.name).toBe('Att göra')
  })

  it('keeps a new list visible across a concurrent fetch and persists its stable id', async () => {
    let resolveAdd: () => void = () => undefined
    firestoreMocks.setDoc.mockReturnValueOnce(new Promise<void>((resolve) => {
      resolveAdd = () => resolve()
    }))
    const store = useListStore()

    const creation = store.createList({ name: '  Weekend jobs  ' })
    const optimisticId = store.lists.find((list) => list.name === 'Weekend jobs')?.id
    expect(optimisticId).toBeTruthy()
    expect(store.lists.find((list) => list.id === optimisticId)).toMatchObject({
      id: optimisticId,
      name: 'Weekend jobs',
    })

    await store.fetchLists()
    expect(store.lists.map((list) => list.id)).toContain(optimisticId)

    resolveAdd()
    await creation
    expect(store.lists.find((list) => list.id === optimisticId)?.id).toBe(optimisticId)
    expect(store.selectedListId).toBe(optimisticId)
    expect(firestoreMocks.setDoc).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ name: 'Weekend jobs' }),
    )
  })

  it('ignores blank list and folder names', async () => {
    const store = useListStore()

    expect(await store.createList({ name: '   ' })).toBeUndefined()
    expect(await store.createFolder({ name: '   ' })).toBeUndefined()
    expect(store.lists).toEqual([])
    expect(store.folders).toEqual([])
    expect(firestoreMocks.setDoc).not.toHaveBeenCalled()
  })

  it('rolls back a folder when Firestore rejects creation', async () => {
    firestoreMocks.setDoc.mockRejectedValueOnce(new Error('folder write failed'))
    const store = useListStore()

    const createdFolder = await store.createFolder({ name: 'Backup folder', order: 3 })

    expect(createdFolder).toBeUndefined()
    expect(store.folders).toEqual([])
    expect(store.error).toBe('folder write failed')
  })

  it('keeps Att göra available when Firestore and cache are unavailable', async () => {
    firestoreMocks.getDocs.mockRejectedValue(new Error('offline'))
    firestoreMocks.getDocsFromCache.mockRejectedValue(new Error('offline'))
    const store = useListStore()

    await store.fetchLists()

    expect(store.lists.map((list) => list.id)).toEqual(['__default__'])
    expect(store.selectedListId).toBe('__default__')
    expect(store.selectedList?.name).toBe('Att göra')
    expect(store.isLoaded).toBe(true)
  })

  it('rolls back an optimistic list update when Firestore rejects', async () => {
    const store = useListStore()
    store.lists.push({
      id: 'list-1',
      name: 'Original name',
      icon: '☷',
      order: 1,
      createdAt: Timestamp.now(),
    })

    firestoreMocks.updateDoc.mockRejectedValueOnce(new Error('update failed'))
    await store.updateList('list-1', { name: 'Changed name' })

    expect(store.lists[0].name).toBe('Original name')
    expect(store.error).toBe('update failed')
  })

  it('persists default-list settings using a valid settings document id', async () => {
    const store = useListStore()
    store.lists.push({
      id: DEFAULT_LIST_ID,
      name: 'Att göra',
      icon: 'list',
      order: 0,
      createdAt: Timestamp.fromMillis(0),
    })

    await store.updateList(DEFAULT_LIST_ID, { showCompletedTasks: false })

    expect(firestoreMocks.collection).toHaveBeenCalledWith({}, 'users', 'user-1', 'settings')
    expect(firestoreMocks.doc).toHaveBeenCalledWith(
      { path: [{}, 'users', 'user-1', 'settings'] },
      'default-list',
    )
    expect(firestoreMocks.setDoc).toHaveBeenCalledWith(
      expect.objectContaining({
        path: [{ path: [{}, 'users', 'user-1', 'settings'] }, 'default-list'],
      }),
      { showCompletedTasks: false },
      { merge: true },
    )
    expect(firestoreMocks.updateDoc).not.toHaveBeenCalled()
  })

  it('updates and rolls back a list theme when Firestore rejects', async () => {
    const store = useListStore()
    store.lists.push({
      id: 'list-1',
      name: 'Original list',
      icon: 'list',
      order: 1,
      createdAt: Timestamp.now(),
      themeColor: '#2564cf',
    })
    firestoreMocks.updateDoc.mockRejectedValueOnce(new Error('theme update failed'))

    store.updateListTheme('list-1', '#107c10')
    expect(store.lists[0].themeColor).toBe('#107c10')
    await Promise.resolve()
    await Promise.resolve()

    expect(store.lists[0].themeColor).toBe('#2564cf')
    expect(store.error).toBe('theme update failed')
  })

  it('does not delete the default list and selects a fallback after deleting the active list', async () => {
    const store = useListStore()
    store.lists.push(
      { id: DEFAULT_LIST_ID, name: 'Att göra', order: 0, icon: 'list', createdAt: Timestamp.fromMillis(0) },
      { id: 'list-1', name: 'First', order: 1, icon: 'list', createdAt: Timestamp.now() },
      { id: 'list-2', name: 'Second', order: 2, icon: 'list', createdAt: Timestamp.now() },
    )
    store.selectedListId = 'list-1'

    expect(await store.deleteList(DEFAULT_LIST_ID)).toBe(false)
    expect(await store.deleteList('list-1')).toBe(true)
    expect(store.lists.some((list) => list.id === 'list-1')).toBe(false)
    expect(store.selectedListId).toBe(DEFAULT_LIST_ID)
  })

  it('moves a list between folders optimistically', async () => {
    const store = useListStore()
    store.folders.push(
      { id: 'folder-1', name: 'First', order: 1 },
      { id: 'folder-2', name: 'Second', order: 2 },
    )
    store.lists.push({
      id: 'list-1',
      name: 'Nested list',
      folderId: 'folder-1',
      icon: '☷',
      order: 1,
      createdAt: Timestamp.now(),
    })

    await store.moveList('list-1', 'folder-2')

    expect(store.foldersWithLists[0].lists).toHaveLength(0)
    expect(store.foldersWithLists[1].lists.map((list) => list.id)).toEqual(['list-1'])
    expect(firestoreMocks.updateDoc).toHaveBeenCalledWith(
      expect.anything(),
      { folderId: 'folder-2' },
    )
  })

  it('moves a list out of a folder and rolls back when Firestore rejects', async () => {
    const store = useListStore()
    store.lists.push({
      id: 'list-1',
      name: 'Nested list',
      folderId: 'folder-1',
      icon: '☷',
      order: 1,
      createdAt: Timestamp.now(),
    })
    firestoreMocks.updateDoc.mockRejectedValueOnce(new Error('move failed'))

    await store.moveList('list-1', null)

    expect(store.lists[0].folderId).toBe('folder-1')
    expect(store.ungroupedLists).toHaveLength(0)
    expect(firestoreMocks.updateDoc).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ folderId: expect.anything() }),
    )
    expect(store.error).toBe('move failed')
  })

  it('rolls back a newly created list when Firestore rejects the write', async () => {
    firestoreMocks.setDoc.mockRejectedValueOnce(new Error('temporarily unavailable'))
    const store = useListStore()

    const createdList = await store.createList({ name: 'Offline list' })

    expect(createdList).toBeUndefined()
    expect(store.lists.map((list) => list.name)).not.toContain('Offline list')
    expect(store.error).toBe('temporarily unavailable')
  })

  it('creates a folder optimistically and persists it with a stable id', async () => {
    const store = useListStore()

    const createdFolder = await store.createFolder({ name: 'Home projects' })

    expect(createdFolder?.name).toBe('Home projects')
    expect(store.folders).toHaveLength(1)
    expect(store.folders[0].id).toBe(createdFolder?.id)
    expect(firestoreMocks.setDoc).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ name: 'Home projects', order: 0 }),
    )
  })

  it('renames and deletes a folder while keeping lists unassigned', async () => {
    const store = useListStore()
    store.folders.push({ id: 'folder-1', name: 'Old name', order: 1 })
    store.lists.push(
      { id: 'list-1', name: 'First', folderId: 'folder-1', order: 1, icon: '☷', createdAt: Timestamp.now() },
      { id: 'list-2', name: 'Second', folderId: 'folder-1', order: 2, icon: '☷', createdAt: Timestamp.now() },
    )
    store.selectedListId = 'list-1'

    await store.updateFolder('folder-1', { name: 'Renamed' })
    const removedLists = await store.deleteFolder('folder-1', false)

    expect(store.folders).toHaveLength(0)
    expect(store.lists.every((list) => !list.folderId)).toBe(true)
    expect(removedLists).toEqual([])
    expect(store.foldersWithLists).toHaveLength(0)
    expect(firestoreMocks.deleteDoc).toHaveBeenCalled()
  })

  it('deletes a folder and returns the contained list ids', async () => {
    const store = useListStore()
    store.folders.push({ id: 'folder-1', name: 'Projects', order: 1 })
    store.lists.push({ id: 'list-1', name: 'Work', folderId: 'folder-1', order: 1, icon: '☷', createdAt: Timestamp.now() })

    const removedLists = await store.deleteFolder('folder-1', true)

    expect(removedLists).toEqual(['list-1'])
    expect(store.lists).toHaveLength(0)
    expect(firestoreMocks.deleteDoc).toHaveBeenCalledTimes(2)
  })
   it('deletes an empty folder', async () => {
     const store = useListStore()
     store.folders.push({ id: 'folder-1', name: 'Empty Folder', order: 1 })

     const removedLists = await store.deleteFolder('folder-1', false)

     expect(removedLists).toEqual([])
     expect(store.folders).toHaveLength(0)
     expect(firestoreMocks.deleteDoc).toHaveBeenCalledTimes(1)
   })


  it('rolls back folder deletion when Firestore rejects', async () => {
    const store = useListStore()
    store.folders.push({ id: 'folder-1', name: 'Projects', order: 1 })
    store.lists.push({ id: 'list-1', name: 'Work', folderId: 'folder-1', order: 1, icon: 'list', createdAt: Timestamp.now() })
    firestoreMocks.deleteDoc.mockRejectedValueOnce(new Error('folder delete failed'))

    const result = await store.deleteFolder('folder-1', true)

    expect(result).toBeNull()
    expect(store.folders).toHaveLength(1)
    expect(store.lists).toHaveLength(1)
    expect(store.lists[0].folderId).toBe('folder-1')
    expect(store.error).toBe('folder delete failed')
  })

  it('clears all user data and selection on logout', () => {
    const store = useListStore()
    store.folders.push({ id: 'folder-1', name: 'Projects', order: 1 })
    store.lists.push({ id: 'list-1', name: 'Work', order: 1, icon: '☷', createdAt: Timestamp.now() })
    store.selectedListId = 'list-1'

    store.clearState()

    expect(store.folders).toEqual([])
    expect(store.lists).toEqual([])
    expect(store.selectedListId).toBeNull()
    expect(store.isLoaded).toBe(false)
  })
})
