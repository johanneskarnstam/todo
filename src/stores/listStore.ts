import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import {
  collection,
  deleteField,
  deleteDoc,
  doc,
  getDocs,
  getDocsFromCache,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
} from 'firebase/firestore'
import { auth, db } from '@/firebase'
import { isMockAuthEnabled, MOCK_USER_ID } from '@/devMode'
import { useToastStore } from '@/stores/toastStore'
import { isBrowserOffline } from '@/composables/useNetworkStatus'
import { failE2EWriteIfRequested } from '@/utils/e2eFailureInjection'
import type { Folder, List, ListSortMode, TaskStatusMode } from '@/types'

const mockListsStorageKey = 'todo-mock-lists'
const mockFoldersStorageKey = 'todo-mock-folders'

const readMockLists = (): List[] | null => {
  if (typeof localStorage === 'undefined') return null
  try {
    const stored = localStorage.getItem(mockListsStorageKey)
    if (!stored) return null
    return JSON.parse(stored).map((list: List & { createdAt: number }) => ({
      ...list,
      createdAt: Timestamp.fromMillis(list.createdAt),
    })) as List[]
  } catch {
    return null
  }
}

const persistMockLists = (listsToPersist: List[]) => {
  if (typeof localStorage === 'undefined') return
  localStorage.setItem(mockListsStorageKey, JSON.stringify(listsToPersist.map((list) => ({
    ...list,
    createdAt: list.createdAt.toMillis(),
  }))))
}

const readMockFolders = (): Folder[] | null => {
  if (typeof localStorage === 'undefined') return null
  try {
    const stored = localStorage.getItem(mockFoldersStorageKey)
    if (!stored) return null
    return JSON.parse(stored) as Folder[]
  } catch {
    return null
  }
}

const persistMockFolders = (foldersToPersist: Folder[]) => {
  if (typeof localStorage === 'undefined') return
  localStorage.setItem(mockFoldersStorageKey, JSON.stringify(foldersToPersist))
}

interface NewListInput {
  name: string
  folderId?: string
  icon?: string
  order?: number
  createdAt?: Timestamp
}

interface NewFolderInput {
  name: string
  order?: number
}

type ListUpdate = Partial<Pick<List, 'name' | 'folderId' | 'icon' | 'order' | 'themeColor' | 'sortMode' | 'newTasksFirst' | 'showCompletedTasks' | 'archiveCompletedTasks' | 'confirmDeletes' | 'showStepsByDefault' | 'viewMode' | 'taskStatusMode'>>
type FolderUpdate = Partial<Pick<Folder, 'name' | 'order'>>

export const DEFAULT_LIST_ID = '__default__'
const DEFAULT_LIST_SETTINGS_ID = 'default-list'

const defaultList: List = {
  id: DEFAULT_LIST_ID,
  name: 'Att göra',
  icon: 'list',
  order: 0,
  createdAt: Timestamp.fromMillis(0),
  sortMode: 'manual',
  newTasksFirst: true,
  showCompletedTasks: true,
  archiveCompletedTasks: false,
  confirmDeletes: true,
  showStepsByDefault: true,
  viewMode: 'detailed',
  taskStatusMode: 'binary',
}

const sortByOrder = <T extends { order: number }>(items: T[]): T[] =>
  [...items].sort((first, second) => first.order - second.order)

export const useListStore = defineStore('lists', () => {
  const folders = ref<Folder[]>([])
  const lists = ref<List[]>([])
  const selectedListId = ref<string | null>(null)
  const isLoaded = ref(false)
  const error = ref<string | null>(null)
  const pendingWriteCount = ref(0)
  const isSaving = computed(() => pendingWriteCount.value > 0)
  const pendingListIds = new Set<string>()
  const pendingFolderIds = new Set<string>()
  const toastStore = useToastStore()

  const reportWriteError = (writeError: unknown, fallback: string) => {
    const message = writeError instanceof Error ? writeError.message : fallback
    error.value = message
    toastStore.show(message)
  }

  const trackWrite = async <T>(write: () => Promise<T>): Promise<T> => {
    if (isMockAuthEnabled) return undefined as T
    pendingWriteCount.value += 1
    try {
      return await write()
    } finally {
      pendingWriteCount.value -= 1
    }
  }

  const foldersWithLists = computed(() =>
    folders.value.map((folder) => ({
      folder,
      lists: lists.value.filter((list) => list.folderId === folder.id),
    })),
  )

  const ungroupedLists = computed(() => lists.value.filter((list) => !list.folderId))
  const selectedList = computed(() => lists.value.find((list) => list.id === selectedListId.value) ?? null)

  const selectFallbackList = () => {
    lists.value = sortByOrder([defaultList, ...lists.value.filter((list) => list.id !== DEFAULT_LIST_ID)])
    selectedListId.value = DEFAULT_LIST_ID
    isLoaded.value = true
  }

  const clearState = () => {
    folders.value = []
    lists.value = []
    selectedListId.value = null
    isLoaded.value = false
    error.value = null
    pendingListIds.clear()
    pendingFolderIds.clear()
  }

  const userCollection = (collectionName: 'folders' | 'lists' | 'settings') => {
    const userId = isMockAuthEnabled ? MOCK_USER_ID : auth.currentUser?.uid
    if (!userId) {
      throw new Error('En inloggad användare krävs för att komma åt listor.')
    }

    return collection(db, 'users', userId, collectionName)
  }

  const fetchLists = async () => {
    error.value = null
    if (!selectedListId.value) selectedListId.value = DEFAULT_LIST_ID

    if (isMockAuthEnabled) {
      const initialLists: List[] = [
        { id: 'local-projects', name: 'Projekt', icon: 'list', order: 1, createdAt: Timestamp.now() },
      ]
      const storedLists = readMockLists()
      const storedFolders = readMockFolders()
      const storedDefault = storedLists?.find((list) => list.id === DEFAULT_LIST_ID)
      const persistedLists = storedLists?.filter((list) => list.id !== DEFAULT_LIST_ID)
      lists.value = sortByOrder([
        { ...defaultList, ...storedDefault },
        ...(persistedLists ?? initialLists),
      ])
      folders.value = sortByOrder(storedFolders ?? [])
      if (!storedLists) persistMockLists(lists.value)
      if (!storedFolders) persistMockFolders(folders.value)
      selectedListId.value = lists.value.some((list) => list.id === selectedListId.value)
        ? selectedListId.value
        : DEFAULT_LIST_ID
      isLoaded.value = true
      return
    }

    try {
      const read = isBrowserOffline() ? getDocsFromCache : getDocs
      const [folderSnapshot, listSnapshot, settingsSnapshot] = await Promise.all([
        read(userCollection('folders')),
        read(userCollection('lists')),
        read(userCollection('settings')),
      ])

      const fetchedFolders = folderSnapshot.docs.map((folder) => ({ id: folder.id, ...folder.data() }) as Folder)
      const fetchedLists = listSnapshot.docs.map((list) => ({ id: list.id, ...list.data() }) as List)
      const fetchedDefault = fetchedLists.find((list) => list.id === DEFAULT_LIST_ID)
      const fetchedDefaultSettings = settingsSnapshot.docs
        .find((setting) => setting.id === DEFAULT_LIST_SETTINGS_ID)
        ?.data() as ListUpdate | undefined
      const pendingFolders = folders.value.filter((folder) => pendingFolderIds.has(folder.id))
      const pendingLists = lists.value.filter((list) => pendingListIds.has(list.id))

      fetchedFolders.forEach((folder) => pendingFolderIds.delete(folder.id))
      fetchedLists.forEach((list) => pendingListIds.delete(list.id))

      folders.value = sortByOrder([
        ...fetchedFolders,
        ...pendingFolders.filter((folder) => !fetchedFolders.some((item) => item.id === folder.id)),
      ])
      lists.value = sortByOrder([
        { ...defaultList, ...fetchedDefault, ...fetchedDefaultSettings },
        ...fetchedLists.filter((list) => list.id !== DEFAULT_LIST_ID),
        ...pendingLists.filter((list) => !fetchedLists.some((item) => item.id === list.id)),
      ])
      selectedListId.value = lists.value.some((list) => list.id === selectedListId.value)
        ? selectedListId.value
        : DEFAULT_LIST_ID
      isLoaded.value = true
    } catch (fetchError) {
      try {
        const [folderSnapshot, listSnapshot, settingsSnapshot] = await Promise.all([
          getDocsFromCache(userCollection('folders')),
          getDocsFromCache(userCollection('lists')),
          getDocsFromCache(userCollection('settings')),
        ])
        const cachedFolders = folderSnapshot.docs.map((folder) => ({ id: folder.id, ...folder.data() }) as Folder)
        const cachedLists = listSnapshot.docs.map((list) => ({ id: list.id, ...list.data() }) as List)
        const cachedDefault = cachedLists.find((list) => list.id === DEFAULT_LIST_ID)
        const cachedDefaultSettings = settingsSnapshot.docs
          .find((setting) => setting.id === DEFAULT_LIST_SETTINGS_ID)
          ?.data() as ListUpdate | undefined
        folders.value = sortByOrder(cachedFolders)
        lists.value = sortByOrder([
          { ...defaultList, ...cachedDefault, ...cachedDefaultSettings },
          ...cachedLists.filter((list) => list.id !== DEFAULT_LIST_ID),
        ])
        selectedListId.value = lists.value.some((list) => list.id === selectedListId.value)
          ? selectedListId.value
          : DEFAULT_LIST_ID
        isLoaded.value = true
      } catch {
        error.value = fetchError instanceof Error ? fetchError.message : 'Listorna kunde inte läsas in.'
        selectFallbackList()
      }
    }
  }

  const createList = async (input: NewListInput) => {
    const name = input.name.trim()
    if (!name) return

    const optimisticId = `optimistic-${crypto.randomUUID()}`
    const previousSelectedListId = selectedListId.value
    const listReference = doc(userCollection('lists'), optimisticId)
    const optimisticList: List = {
      id: optimisticId,
      name,
      ...(input.folderId ? { folderId: input.folderId } : {}),
      icon: input.icon ?? 'list',
      order: input.order ?? lists.value.length,
      createdAt: input.createdAt ?? Timestamp.now(),
      sortMode: 'manual',
      newTasksFirst: true,
      showCompletedTasks: true,
      archiveCompletedTasks: false,
      confirmDeletes: true,
      showStepsByDefault: true,
      viewMode: 'detailed',
      taskStatusMode: 'binary',
    }

    lists.value = sortByOrder([...lists.value, optimisticList])
    pendingListIds.add(optimisticId)
    selectedListId.value = optimisticId
    error.value = null

    if (isMockAuthEnabled) {
      try {
        failE2EWriteIfRequested('create-list')
        persistMockLists(lists.value)
        return optimisticList
      } catch (createError) {
        lists.value = lists.value.filter((list) => list.id !== optimisticId)
        pendingListIds.delete(optimisticId)
        selectedListId.value = previousSelectedListId
        reportWriteError(createError, 'Listan kunde inte skapas.')
        return
      }
    }

    try {
      await trackWrite(() => setDoc(listReference, {
        name: optimisticList.name,
        ...(optimisticList.folderId ? { folderId: optimisticList.folderId } : {}),
        icon: optimisticList.icon,
        order: optimisticList.order,
        sortMode: optimisticList.sortMode,
        newTasksFirst: optimisticList.newTasksFirst,
        showCompletedTasks: optimisticList.showCompletedTasks,
        archiveCompletedTasks: optimisticList.archiveCompletedTasks,
        confirmDeletes: optimisticList.confirmDeletes,
        showStepsByDefault: optimisticList.showStepsByDefault,
        viewMode: optimisticList.viewMode,
        taskStatusMode: optimisticList.taskStatusMode,
        createdAt: input.createdAt ?? serverTimestamp(),
      }))
      return optimisticList
    } catch (createError) {
      lists.value = lists.value.filter((list) => list.id !== optimisticId)
      pendingListIds.delete(optimisticId)
      selectedListId.value = previousSelectedListId
      reportWriteError(createError, 'Listan kunde inte skapas.')
    }
  }

  const createFolder = async (input: NewFolderInput) => {
    const name = input.name.trim()
    if (!name) return

    const optimisticId = `optimistic-${crypto.randomUUID()}`
    const folderReference = doc(userCollection('folders'), optimisticId)
    const optimisticFolder: Folder = {
      id: optimisticId,
      name,
      order: input.order ?? folders.value.length,
    }

    folders.value = sortByOrder([...folders.value, optimisticFolder])
    pendingFolderIds.add(optimisticId)
    error.value = null

    if (isMockAuthEnabled) {
      persistMockFolders(folders.value)
      return optimisticFolder
    }

    try {
      await trackWrite(() => setDoc(folderReference, {
        name: optimisticFolder.name,
        order: optimisticFolder.order,
      }))
      return optimisticFolder
    } catch (createError) {
      folders.value = folders.value.filter((folder) => folder.id !== optimisticId)
      pendingFolderIds.delete(optimisticId)
      reportWriteError(createError, 'Mappen kunde inte skapas.')
    }
  }

  const updateList = async (listId: string, updates: ListUpdate) => {
    const isDefaultListSettingsUpdate = listId === DEFAULT_LIST_ID
      && Object.keys(updates).every((key) => key === 'sortMode' || key === 'newTasksFirst' || key === 'showCompletedTasks' || key === 'archiveCompletedTasks' || key === 'confirmDeletes' || key === 'showStepsByDefault' || key === 'viewMode' || key === 'taskStatusMode')
    if (listId === DEFAULT_LIST_ID && !isDefaultListSettingsUpdate) return

    const currentList = lists.value.find((list) => list.id === listId)
    if (!currentList) return

    const previousList = { ...currentList }
    Object.assign(currentList, updates)
    lists.value = sortByOrder(lists.value)
    error.value = null

    try {
      if (isMockAuthEnabled) {
        failE2EWriteIfRequested('update-list')
        persistMockLists(lists.value)
      } else {
        await trackWrite(() => isDefaultListSettingsUpdate
          ? setDoc(doc(userCollection('settings'), DEFAULT_LIST_SETTINGS_ID), updates, { merge: true })
          : updateDoc(doc(userCollection('lists'), listId), updates))
      }
    } catch (updateError) {
      lists.value = lists.value.map((list) => (list.id === listId ? previousList : list))
      reportWriteError(updateError, 'Listan kunde inte uppdateras.')
    }
  }

  const moveList = async (listId: string, folderId: string | null) => {
    if (listId === DEFAULT_LIST_ID) return

    const currentList = lists.value.find((list) => list.id === listId)
    if (!currentList) return

    const previousList = { ...currentList }
    if (folderId) {
      currentList.folderId = folderId
    } else {
      delete currentList.folderId
    }
    if (isMockAuthEnabled) persistMockLists(lists.value)

    try {
      await trackWrite(() => updateDoc(doc(userCollection('lists'), listId), {
        folderId: folderId ?? deleteField(),
      }))
    } catch (moveError) {
      lists.value = lists.value.map((list) => (list.id === listId ? previousList : list))
      reportWriteError(moveError, 'Listan kunde inte flyttas.')
    }
  }

  const updateListTheme = (listId: string, themeColor: string) => {
    void updateList(listId, { themeColor })
  }

  const updateListSortMode = (listId: string, sortMode: ListSortMode) => {
    void updateList(listId, { sortMode })
  }

  const updateListTaskStatusMode = (listId: string, taskStatusMode: TaskStatusMode) => {
    void updateList(listId, { taskStatusMode })
  }

  const deleteList = async (listId: string) => {
    if (listId === DEFAULT_LIST_ID) return false

    const listIndex = lists.value.findIndex((list) => list.id === listId)
    if (listIndex < 0) return false

    const [deletedList] = lists.value.splice(listIndex, 1)
    if (selectedListId.value === listId) selectedListId.value = lists.value[0]?.id ?? null
    if (isMockAuthEnabled) persistMockLists(lists.value)

    try {
      await trackWrite(() => deleteDoc(doc(userCollection('lists'), listId)))
      toastStore.showAction('Lista borttagen', 'Ångra', () => {
        lists.value.splice(Math.min(listIndex, lists.value.length), 0, deletedList)
        lists.value = sortByOrder(lists.value)
        selectedListId.value = deletedList.id
        if (isMockAuthEnabled) {
          persistMockLists(lists.value)
        } else {
          void trackWrite(() => setDoc(doc(userCollection('lists'), deletedList.id), {
            name: deletedList.name,
            ...(deletedList.folderId ? { folderId: deletedList.folderId } : {}),
            icon: deletedList.icon,
            order: deletedList.order,
            ...(deletedList.sortMode ? { sortMode: deletedList.sortMode } : {}),
            ...(deletedList.newTasksFirst !== undefined ? { newTasksFirst: deletedList.newTasksFirst } : {}),
            ...(deletedList.showCompletedTasks !== undefined ? { showCompletedTasks: deletedList.showCompletedTasks } : {}),
            ...(deletedList.archiveCompletedTasks !== undefined ? { archiveCompletedTasks: deletedList.archiveCompletedTasks } : {}),
            ...(deletedList.confirmDeletes !== undefined ? { confirmDeletes: deletedList.confirmDeletes } : {}),
            ...(deletedList.showStepsByDefault !== undefined ? { showStepsByDefault: deletedList.showStepsByDefault } : {}),
            ...(deletedList.viewMode ? { viewMode: deletedList.viewMode } : {}),
            ...(deletedList.taskStatusMode ? { taskStatusMode: deletedList.taskStatusMode } : {}),
            ...(deletedList.themeColor ? { themeColor: deletedList.themeColor } : {}),
            createdAt: deletedList.createdAt,
          }))
        }
      })
      return true
    } catch (deleteError) {
      lists.value = sortByOrder([...lists.value, deletedList])
      selectedListId.value ??= listId
      reportWriteError(deleteError, 'Listan kunde inte tas bort.')
      return false
    }
  }

  const deleteFolder = async (folderId: string, deleteContainedLists: boolean) => {
    const containedLists = lists.value.filter((list) => list.folderId === folderId)
    const previousLists = [...lists.value]
    const previousFolders = [...folders.value]
    const removedListIds = deleteContainedLists ? containedLists.map((list) => list.id) : []

    if (deleteContainedLists) {
      lists.value = lists.value.filter((list) => list.folderId !== folderId)
      if (containedLists.some((list) => list.id === selectedListId.value)) {
        selectedListId.value = lists.value[0]?.id ?? null
      }
    } else {
      lists.value = lists.value.map((list) => {
        if (list.folderId !== folderId) return list
        const { folderId: _folderId, ...listWithoutFolder } = list
        return listWithoutFolder
      })
    }
    folders.value = folders.value.filter((folder) => folder.id !== folderId)
    if (isMockAuthEnabled) {
      persistMockLists(lists.value)
      persistMockFolders(folders.value)
    }

    try {
      await trackWrite(async () => {
        await deleteDoc(doc(userCollection('folders'), folderId))
        await Promise.all(
        containedLists.map((list) =>
          deleteContainedLists
            ? deleteDoc(doc(userCollection('lists'), list.id))
            : updateDoc(doc(userCollection('lists'), list.id), { folderId: deleteField() }),
        ),
        )
      })
      return removedListIds
    } catch (deleteError) {
      lists.value = previousLists
      folders.value = previousFolders
      reportWriteError(deleteError, 'Mappen kunde inte tas bort.')
      return null
    }
  }

  const updateFolder = async (folderId: string, updates: FolderUpdate) => {
    const currentFolder = folders.value.find((folder) => folder.id === folderId)
    if (!currentFolder) return

    const previousFolder = { ...currentFolder }
    Object.assign(currentFolder, updates)
    folders.value = sortByOrder(folders.value)
    if (isMockAuthEnabled) persistMockFolders(folders.value)

    try {
      await trackWrite(() => updateDoc(doc(userCollection('folders'), folderId), updates))
    } catch (updateError) {
      folders.value = folders.value.map((folder) => (folder.id === folderId ? previousFolder : folder))
      reportWriteError(updateError, 'Mappen kunde inte uppdateras.')
    }
  }

  const selectList = (listId: string) => {
    if (lists.value.some((list) => list.id === listId)) {
      selectedListId.value = listId
    }
  }

  return {
    folders,
    lists,
    foldersWithLists,
    ungroupedLists,
    selectedList,
    selectedListId,
    isLoaded,
    isSaving,
    error,
    clearState,
    fetchLists,
    createFolder,
    createList,
    updateListTheme,
    updateListSortMode,
    updateListTaskStatusMode,
    deleteList,
    deleteFolder,
    moveList,
    updateList,
    updateFolder,
    selectList,
  }
})
