import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { Timestamp } from 'firebase/firestore'
import { useListStore } from '@/stores/listStore'
import { useTaskStore } from '@/stores/taskStore'
import { useToastStore } from '@/stores/toastStore'

const firestoreMocks = vi.hoisted(() => ({
  addDoc: vi.fn(),
  collection: vi.fn(),
  deleteDoc: vi.fn(),
  deleteField: vi.fn(() => 'delete-field'),
  doc: vi.fn(),
  getDocs: vi.fn(),
  getDocsFromCache: vi.fn(),
  serverTimestamp: vi.fn(() => 'server-timestamp'),
  updateDoc: vi.fn(),
  writeBatch: vi.fn(),
}))

vi.mock('@/firebase', () => ({
  app: {},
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

const taskDocument = (id: string, data: Record<string, unknown>) => ({ id, data: () => data })

const deferred = <T>() => {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

describe('useTaskStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    let nextDocumentId = 0
    firestoreMocks.collection.mockImplementation((...path: string[]) => ({ path }))
    firestoreMocks.doc.mockImplementation((...path: string[]) => ({ path, id: `generated-${nextDocumentId++}` }))
    firestoreMocks.getDocs.mockResolvedValue(snapshot([]))
    firestoreMocks.getDocsFromCache.mockResolvedValue(snapshot([]))
    firestoreMocks.addDoc.mockResolvedValue({ id: 'persisted-id' })
    firestoreMocks.updateDoc.mockResolvedValue(undefined)
    firestoreMocks.deleteDoc.mockResolvedValue(undefined)
    firestoreMocks.writeBatch.mockReturnValue({
      set: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      commit: vi.fn().mockResolvedValue(undefined),
    })
  })

  it('clears tasks, steps, and active view on logout', () => {
    const store = useTaskStore()
    store.tasks.push({
      id: 'task-1', listId: 'list-1', title: 'Task', completed: false, important: false,
      myDay: true, createdAt: Timestamp.now(),
    })
    store.allSteps.push({
      id: 'step-1', taskId: 'task-1', title: 'Step', completed: false, createdAt: Timestamp.now(),
    })
    store.setListView('list-1')
    store.activeTaskId = 'task-1'

    store.clearState()

    expect(store.tasks).toEqual([])
    expect(store.allSteps).toEqual([])
    expect(store.activeTaskId).toBeNull()
    expect(store.activeView).toBeNull()
  })

  it('filters loaded tasks by custom list, Important, and My day views', async () => {
    const createdAt = Timestamp.now()
    firestoreMocks.getDocs.mockResolvedValueOnce(
      snapshot([
        taskDocument('list-task', {
          listId: 'list-1',
          title: 'List task',
          completed: false,
          important: false,
          myDay: false,
          createdAt,
        }),
        taskDocument('important-task', {
          listId: 'list-2',
          title: 'Important task',
          completed: true,
          important: true,
          myDay: false,
          createdAt,
        }),
        taskDocument('today-task', {
          listId: 'list-2',
          title: 'Today task',
          completed: false,
          important: false,
          myDay: true,
          createdAt,
        }),
        taskDocument('planned-task', {
          listId: 'list-2',
          title: 'Planned task',
          completed: false,
          important: false,
          myDay: false,
          dueDate: '2026-10-01',
          createdAt,
        }),
      ]),
    )

    const store = useTaskStore()
    await store.fetchTasks()

    expect(store.tasks.find((task) => task.id === 'important-task')).toMatchObject({ priority: 'high', important: true })
    expect(store.tasks.find((task) => task.id === 'list-task')).toMatchObject({ priority: 'normal', important: false })
    expect(store.smartViewCounts).toEqual({ myDay: 1, important: 0, planned: 1, archived: 0 })

    store.setListView('list-1')
    expect(store.visibleTasks.map((task) => task.id)).toEqual(['list-task'])
    expect(store.priorityCounts).toEqual({ low: 0, normal: 1, high: 0, urgent: 0 })

    store.setListView('list-2')
    expect(store.priorityCounts).toEqual({ low: 0, normal: 2, high: 1, urgent: 0 })

    store.setSmartView('important')
    expect(store.visibleTasks.map((task) => task.id)).toEqual(['important-task'])
    expect(store.completedTasks.map((task) => task.id)).toEqual(['important-task'])

    store.setSmartView('myDay')
    expect(store.visibleTasks.map((task) => task.id)).toEqual(['today-task'])

    store.setSmartView('planned')
    expect(store.visibleTasks.map((task) => task.id)).toEqual(['planned-task'])
  })

  it('counts steps for every task and keeps counts when the active task changes', async () => {
    const createdAt = Timestamp.now()
    firestoreMocks.getDocs
      .mockResolvedValueOnce(
        snapshot([
          taskDocument('task-1', {
            listId: 'list-1',
            title: 'First task',
            completed: false,
            important: false,
            myDay: false,
            createdAt,
          }),
          taskDocument('task-2', {
            listId: 'list-1',
            title: 'Second task',
            completed: false,
            important: false,
            myDay: false,
            createdAt,
          }),
        ]),
      )
      .mockResolvedValueOnce(
        snapshot([
          taskDocument('step-1', { taskId: 'task-1', title: 'One', completed: true, createdAt }),
          taskDocument('step-2', { taskId: 'task-1', title: 'Two', completed: false, createdAt }),
          taskDocument('step-3', { taskId: 'task-1', title: 'Three', completed: true, createdAt }),
        ]),
      )
      .mockResolvedValueOnce(
        snapshot([taskDocument('step-4', { taskId: 'task-2', title: 'Four', completed: false, createdAt })]),
      )

    const store = useTaskStore()
    await store.fetchTasks()

    expect(store.taskStepCounts.get('task-1')).toEqual({ completed: 2, total: 3 })
    expect(store.taskStepCounts.get('task-2')).toEqual({ completed: 0, total: 1 })

    store.activeTaskId = 'task-1'
    await Promise.resolve()

    expect(store.taskStepCounts.get('task-2')).toEqual({ completed: 0, total: 1 })
  })

  it('loads step counts from cache when task and step reads are offline', async () => {
    const createdAt = Timestamp.now()
    firestoreMocks.getDocs
      .mockRejectedValueOnce(new Error('offline'))
      .mockRejectedValueOnce(new Error('offline'))
    firestoreMocks.getDocsFromCache
      .mockResolvedValueOnce(
        snapshot([
          taskDocument('task-1', {
            listId: 'list-1',
            title: 'Cached task',
            completed: false,
            important: false,
            myDay: false,
            createdAt,
          }),
        ]),
      )
      .mockResolvedValueOnce(
        snapshot([taskDocument('step-1', { taskId: 'task-1', title: 'Cached step', completed: true, createdAt })]),
      )

    const store = useTaskStore()
    await store.fetchTasks()

    expect(store.taskStepCounts.get('task-1')).toEqual({ completed: 1, total: 1 })
  })

  it('adds a task optimistically and replaces its temporary id after persistence', async () => {
    const pending = deferred<{ id: string }>()
    firestoreMocks.addDoc.mockReturnValueOnce(pending.promise)
    const store = useTaskStore()

    const creation = store.createTask({ listId: 'list-1', title: '  Buy paint  ' })

    expect(store.tasks).toHaveLength(1)
    expect(store.tasks[0]).toMatchObject({
      id: expect.stringContaining('optimistic-'),
      listId: 'list-1',
      title: 'Buy paint',
    })

    pending.resolve({ id: 'task-1' })
    await creation

    expect(store.tasks[0].id).toBe('task-1')
    expect(firestoreMocks.addDoc).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ title: 'Buy paint', listId: 'list-1' }),
    )
  })

  it('places new tasks first by default in manual order', async () => {
    const store = useTaskStore()
    store.tasks.push({
      id: 'older-task', listId: 'list-1', title: 'Older task', completed: false, important: false,
      myDay: false, createdAt: Timestamp.fromMillis(1), order: 0,
    })

    await store.createTask({ listId: 'list-1', title: 'New task' })

    expect(store.tasks.map((task) => task.title)).toEqual(['New task', 'Older task'])
    expect(store.tasks[0].order).toBe(-1)
  })

  it('persists optional task fields when creating a task', async () => {
    const store = useTaskStore()
    const reminder = { mode: 'relative' as const, offsetMinutes: 60 as const }

    await store.createTask({
      listId: 'list-1',
      title: 'Review brief',
      note: 'Check the attached notes',
      dueDate: '2026-10-01',
      dueTimeZone: 'Europe/Stockholm',
      reminder,
      tags: ['Work Tag', 'review'],
      important: true,
      myDay: true,
      completed: false,
      status: 'inProgress',
    })

    expect(store.tasks[0]).toMatchObject({
      title: 'Review brief',
      note: 'Check the attached notes',
      dueDate: '2026-10-01',
      dueTimeZone: 'Europe/Stockholm',
      reminders: [reminder],
      tags: ['work-tag', 'review'],
      important: true,
      myDay: true,
      completed: false,
      status: 'inProgress',
    })
    expect(firestoreMocks.addDoc).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        note: 'Check the attached notes',
        dueDate: '2026-10-01',
        dueTimeZone: 'Europe/Stockholm',
        reminders: [reminder],
        tags: ['work-tag', 'review'],
        important: true,
        myDay: true,
        completed: false,
        status: 'inProgress',
      }),
    )
  })

  it('archives completed tasks when their list enables automatic archiving', async () => {
    const listStore = useListStore()
    listStore.lists.push({
      id: 'list-1', name: 'Archive list', icon: 'list', order: 0, createdAt: Timestamp.now(), archiveCompletedTasks: true,
    })
    const store = useTaskStore()
    store.tasks.push({
      id: 'task-1', listId: 'list-1', title: 'Archive me', completed: false, important: false,
      myDay: false, createdAt: Timestamp.now(),
    })

    store.setTaskStatus('task-1', 'completed', 'binary')
    await Promise.resolve()
    await Promise.resolve()

    expect(store.tasks[0]).toMatchObject({ completed: true, status: 'completed', archived: true })
  })

  it('rolls back an optimistic completion when Firestore rejects the update', async () => {
    const createdAt = Timestamp.now()
    firestoreMocks.getDocs.mockResolvedValueOnce(
      snapshot([
        taskDocument('task-1', {
          listId: 'list-1',
          title: 'Finish wall',
          completed: false,
          important: false,
          myDay: false,
          createdAt,
        }),
      ]),
    )
    const pending = deferred<void>()
    firestoreMocks.updateDoc.mockReturnValueOnce(pending.promise)
    const store = useTaskStore()
    await store.fetchTasks()

    store.toggleCompleted('task-1')
    expect(store.tasks[0].completed).toBe(true)

    pending.reject(new Error('offline write failed'))
    await Promise.resolve()
    await Promise.resolve()

    expect(store.tasks[0].completed).toBe(false)
    expect(store.error).toBe('offline write failed')
  })

  it('toggles completion, importance, and My day state optimistically', async () => {
    const createdAt = Timestamp.now()
    firestoreMocks.getDocs.mockResolvedValueOnce(
      snapshot([taskDocument('task-1', {
        listId: 'list-1',
        title: 'Finish wall',
        completed: false,
        important: false,
        myDay: false,
        createdAt,
      })]),
    )
    const store = useTaskStore()
    await store.fetchTasks()

    store.toggleCompleted('task-1')
    store.toggleImportant('task-1')
    store.toggleMyDay('task-1')

    expect(store.tasks[0]).toMatchObject({ completed: true, important: true, priority: 'high', myDay: true })
    expect(firestoreMocks.updateDoc).toHaveBeenCalledWith(expect.anything(), { completed: true, status: 'completed' })
    expect(firestoreMocks.updateDoc).toHaveBeenCalledWith(expect.anything(), { important: true, priority: 'high' })
    expect(firestoreMocks.updateDoc).toHaveBeenCalledWith(expect.anything(), { myDay: true })
  })

  it('rolls back an optimistic importance update when Firestore rejects', async () => {
    const createdAt = Timestamp.now()
    firestoreMocks.getDocs.mockResolvedValueOnce(
      snapshot([taskDocument('task-1', {
        listId: 'list-1',
        title: 'Important task',
        completed: false,
        important: false,
        myDay: false,
        createdAt,
      })]),
    )
    firestoreMocks.updateDoc.mockRejectedValueOnce(new Error('important update failed'))
    const store = useTaskStore()
    await store.fetchTasks()

    store.toggleImportant('task-1')
    await Promise.resolve()
    await Promise.resolve()

    expect(store.tasks[0].important).toBe(false)
    expect(store.tasks[0].priority).toBe('normal')
    expect(store.error).toBe('important update failed')
  })

  it('sets urgent priority and treats it as important', async () => {
    const store = useTaskStore()
    store.tasks.push({
      id: 'task-1', listId: 'list-1', title: 'Task', completed: false, important: false,
      priority: 'normal', myDay: false, createdAt: Timestamp.now(),
    })

    await store.updateTask('task-1', { priority: 'urgent' })

    expect(store.tasks[0]).toMatchObject({ priority: 'urgent', important: true })
    expect(firestoreMocks.updateDoc).toHaveBeenCalledWith(expect.anything(), { priority: 'urgent', important: true })
  })

  it('adds and toggles steps optimistically for the active task', async () => {
    const store = useTaskStore()
    store.setActiveTask('task-1')
    await Promise.resolve()

    const pendingCreate = deferred<{ id: string }>()
    firestoreMocks.addDoc.mockReturnValueOnce(pendingCreate.promise)
    const creation = store.createStep({ taskId: 'task-1', title: '  Measure wall  ' })

    expect(store.activeSteps).toHaveLength(1)
    expect(store.activeSteps[0].title).toBe('Measure wall')
    expect(store.taskStepCounts.get('task-1')).toEqual({ completed: 0, total: 1 })

    pendingCreate.resolve({ id: 'step-1' })
    await creation
    expect(store.activeSteps[0].id).toBe('step-1')

    const pendingToggle = deferred<void>()
    firestoreMocks.updateDoc.mockReturnValueOnce(pendingToggle.promise)
    store.toggleStep('step-1')
    expect(store.activeSteps[0].completed).toBe(true)
    expect(store.taskStepCounts.get('task-1')).toEqual({ completed: 1, total: 1 })
    pendingToggle.resolve()
    await pendingToggle.promise
  })

  it('updates details fields and deletes tasks optimistically', async () => {
    const createdAt = Timestamp.now()
    firestoreMocks.getDocs.mockResolvedValueOnce(
      snapshot([
        taskDocument('task-1', {
          listId: 'list-1',
          title: 'Write notes',
          completed: false,
          important: false,
          myDay: false,
          createdAt,
        }),
      ]),
    )
    const store = useTaskStore()
    await store.fetchTasks()

    store.setActiveTask('task-1')
    store.toggleMyDay('task-1')
    store.setDueDate('task-1', '2026-09-30')
    store.saveNote('task-1', 'Use the blue paint.')
    await store.updateTask('task-1', { tags: ['jobb', 'hem'] })

    expect(store.activeTask).toMatchObject({
      myDay: true,
      dueDate: '2026-09-30',
      dueTimeZone: 'Europe/Stockholm',
      note: 'Use the blue paint.',
      tags: ['jobb', 'hem'],
    })
    expect(firestoreMocks.updateDoc).toHaveBeenCalledWith(expect.anything(), {
      dueDate: '2026-09-30',
      dueTimeZone: 'Europe/Stockholm',
    })
    expect(firestoreMocks.updateDoc).toHaveBeenCalledWith(expect.anything(), { tags: ['jobb', 'hem'] })

    firestoreMocks.getDocs.mockResolvedValueOnce(
      snapshot([taskDocument('task-1', {
        listId: 'list-1',
        title: 'Write notes',
        completed: false,
        important: false,
        myDay: true,
        dueDate: '2026-09-30',
        note: 'Use the blue paint.',
        tags: ['jobb', 'hem'],
        createdAt,
      })]),
    )
    await store.fetchTasks()
    expect(store.tasks[0].tags).toEqual(['jobb', 'hem'])

    await store.deleteTask('task-1')
    expect(store.tasks).toHaveLength(0)
    expect(store.activeTaskId).toBe(null)
    expect(firestoreMocks.writeBatch).toHaveBeenCalled()
  })

  it('links tasks in both directions with one optimistic batch', async () => {
    const createdAt = Timestamp.now()
    const batch = {
      set: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      commit: vi.fn().mockResolvedValue(undefined),
    }
    firestoreMocks.writeBatch.mockReturnValueOnce(batch)
    const store = useTaskStore()
    store.tasks.push(
      { id: 'task-1', listId: 'list-1', title: 'First', completed: false, important: false, myDay: false, createdAt },
      { id: 'task-2', listId: 'list-2', title: 'Second', completed: false, important: false, myDay: false, createdAt },
    )

    await store.linkTasks('task-1', 'task-2')

    expect(store.tasks.map((item) => item.relatedTaskIds)).toEqual([['task-2'], ['task-1']])
    expect(batch.update).toHaveBeenCalledTimes(2)
    expect(batch.commit).toHaveBeenCalledOnce()

    await store.unlinkTasks('task-1', 'task-2')
    expect(store.tasks.map((item) => item.relatedTaskIds)).toEqual([undefined, undefined])
  })

  it('restores all task metadata and deleted steps when undo is selected', async () => {
    const createdAt = new Timestamp(1_765_000_000, 123_000_000)
    const dueDate = new Timestamp(1_766_000_000, 456_000_000)
    const batch = {
      set: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      commit: vi.fn().mockResolvedValue(undefined),
    }
    firestoreMocks.writeBatch.mockReturnValue(batch)
    const store = useTaskStore()
    store.tasks.push(
      {
        id: 'task-1',
        listId: 'list-1',
        title: 'Restore every field',
        completed: false,
        status: 'inProgress',
        important: true,
        priority: 'urgent',
        myDay: true,
        dueDate,
        dueTimeZone: 'Europe/Stockholm',
        reminders: [{ mode: 'relative', offsetMinutes: 60 }],
        note: '',
        externalUrls: ['https://example.com/plan'],
        relatedTaskIds: ['task-2'],
        tags: ['arbete'],
        archived: true,
        createdAt,
      },
      {
        id: 'task-2',
        listId: 'list-1',
        title: 'Related task',
        completed: false,
        important: false,
        myDay: false,
        relatedTaskIds: ['task-1'],
        createdAt,
      },
    )
    store.allSteps.push({
      id: 'step-1',
      taskId: 'task-1',
      title: 'Restore this step',
      completed: true,
      createdAt,
      order: 2,
    })

    await store.deleteTask('task-1')
    expect(store.allSteps).toEqual([])
    useToastStore().toasts[0]?.action?.()

    await vi.waitFor(() => expect(store.allSteps).toHaveLength(1))

    expect(batch.set).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      listId: 'list-1',
      title: 'Restore every field',
      completed: false,
      status: 'inProgress',
      important: true,
      priority: 'urgent',
      myDay: true,
      dueDate,
      dueTimeZone: 'Europe/Stockholm',
      reminders: [{ mode: 'relative', offsetMinutes: 60 }],
      note: '',
      externalUrls: ['https://example.com/plan'],
      relatedTaskIds: ['task-2'],
      tags: ['arbete'],
      archived: true,
      createdAt,
    }))
    expect(batch.set.mock.calls[0]?.[1]).not.toHaveProperty('order')
    expect(store.allSteps).toEqual([{
      id: 'step-1',
      taskId: 'task-1',
      title: 'Restore this step',
      completed: true,
      createdAt,
      order: 2,
    }])
    expect(store.tasks.find((task) => task.id === 'task-2')?.relatedTaskIds).toEqual(['task-1'])
  })

  it('rolls back both task links when the Firestore batch is rejected', async () => {
    const createdAt = Timestamp.now()
    const batch = {
      set: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      commit: vi.fn().mockRejectedValue(new Error('write rejected')),
    }
    firestoreMocks.writeBatch.mockReturnValueOnce(batch)
    const store = useTaskStore()
    store.tasks.push(
      { id: 'task-1', listId: 'list-1', title: 'First', completed: false, important: false, myDay: false, createdAt },
      { id: 'task-2', listId: 'list-2', title: 'Second', completed: false, important: false, myDay: false, createdAt },
    )

    await store.linkTasks('task-1', 'task-2')

    expect(store.tasks.map((item) => item.relatedTaskIds)).toEqual([undefined, undefined])
    expect(store.error).toBe('write rejected')
  })

  it('saves multiple external URLs and migrates a legacy single URL optimistically', async () => {
    const createdAt = Timestamp.now()
    const store = useTaskStore()
    store.tasks.push({
      id: 'task-1',
      listId: 'list-1',
      title: 'Open website',
      completed: false,
      important: false,
      myDay: false,
      createdAt,
      externalUrl: 'https://legacy.example.com',
    })

    await store.saveExternalUrls('task-1', ['https://legacy.example.com', ' https://example.com '])
    expect(store.tasks[0].externalUrls).toEqual(['https://legacy.example.com', 'https://example.com'])
    expect(store.tasks[0].externalUrl).toBeUndefined()
    expect(firestoreMocks.updateDoc).toHaveBeenCalledWith(expect.anything(), {
      externalUrls: ['https://legacy.example.com', 'https://example.com'],
      externalUrl: 'delete-field',
    })

    await store.saveExternalUrls('task-1', [])
    expect(store.tasks[0].externalUrls).toBeUndefined()
    expect(firestoreMocks.updateDoc).toHaveBeenLastCalledWith(expect.anything(), {
      externalUrls: 'delete-field',
      externalUrl: 'delete-field',
    })
  })

  it('restores saved URLs after an external URL update is rejected', async () => {
    const createdAt = Timestamp.now()
    const store = useTaskStore()
    store.tasks.push({
      id: 'task-1',
      listId: 'list-1',
      title: 'Open website',
      completed: false,
      important: false,
      myDay: false,
      createdAt,
      externalUrls: ['https://first.example.com'],
    })
    firestoreMocks.updateDoc.mockRejectedValueOnce(new Error('write rejected'))

    await store.saveExternalUrls('task-1', ['https://second.example.com'])

    expect(store.tasks[0].externalUrls).toEqual(['https://first.example.com'])
    expect(store.error).toBe('write rejected')
  })

  it('updates task reminders and cleans up legacy reminder field', async () => {
    const createdAt = Timestamp.now()
    firestoreMocks.getDocs.mockResolvedValueOnce(
      snapshot([
        taskDocument('task-remind-1', {
          listId: 'list-1',
          title: 'Remind me',
          completed: false,
          important: false,
          myDay: false,
          dueDate: '2026-10-15',
          reminder: { offsetMinutes: 60 },
          createdAt,
        }),
      ]),
    )
    const store = useTaskStore()
    await store.fetchTasks()

    expect(store.tasks.find((t) => t.id === 'task-remind-1')?.reminders).toEqual([
      { mode: 'relative', offsetMinutes: 60 },
    ])

    await store.updateTask('task-remind-1', {
      reminders: [
        { mode: 'relative', offsetMinutes: 10 },
        { mode: 'absolute', at: '2026-10-14T10:00', timeZone: 'Europe/Stockholm' },
      ],
    })

    const updated = store.tasks.find((t) => t.id === 'task-remind-1')
    expect(updated?.reminders).toHaveLength(2)
    expect(firestoreMocks.updateDoc).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        reminders: [
          { mode: 'relative', offsetMinutes: 10 },
          { mode: 'absolute', at: '2026-10-14T10:00', timeZone: 'Europe/Stockholm' },
        ],
      }),
    )

    // Clear due date: relative reminder should be removed, absolute retained
    store.setDueDate('task-remind-1', '')
    expect(updated?.dueDate).toBeUndefined()
    expect(updated?.reminders).toEqual([
      { mode: 'absolute', at: '2026-10-14T10:00', timeZone: 'Europe/Stockholm' },
    ])
  })

  it('moves a task to the end of another list', async () => {
    const createdAt = Timestamp.now()
    const store = useTaskStore()
    store.tasks.push(
      { id: 'task-1', listId: 'list-1', title: 'Move me', completed: false, important: false, myDay: false, order: 0, createdAt },
      { id: 'task-2', listId: 'list-2', title: 'Already there', completed: false, important: false, myDay: false, order: 2, createdAt },
    )

    await store.moveTask('task-1', 'list-2', 'Projekt')

    expect(store.tasks.map((task) => [task.id, task.listId, task.order])).toEqual([
      ['task-2', 'list-2', 2],
      ['task-1', 'list-2', 3],
    ])
    expect(firestoreMocks.updateDoc).toHaveBeenCalledWith(expect.anything(), { listId: 'list-2', order: 3 })
  })

  it('rolls back a task move when Firestore rejects it', async () => {
    const store = useTaskStore()
    store.tasks.push({
      id: 'task-1', listId: 'list-1', title: 'Move me', completed: false, important: false,
      myDay: false, order: 1, createdAt: Timestamp.now(),
    })
    firestoreMocks.updateDoc.mockRejectedValueOnce(new Error('move failed'))

    await store.moveTask('task-1', 'list-2')

    expect(store.tasks[0]).toMatchObject({ listId: 'list-1', order: 1 })
    expect(store.error).toBe('move failed')
  })

  it('deletes a subtask optimistically without changing the parent task', async () => {
    const store = useTaskStore()
    store.setActiveTask('task-1')
    await Promise.resolve()
    await store.createStep({ taskId: 'task-1', title: 'Remove this step' })

    await store.deleteStep('persisted-id')

    expect(store.activeSteps).toHaveLength(0)
    expect(store.taskStepCounts.has('task-1')).toBe(false)
    expect(firestoreMocks.deleteDoc).toHaveBeenCalledWith(expect.anything())
  })

  it('rolls back a subtask completion when Firestore rejects', async () => {
    const store = useTaskStore()
    store.activeTaskId = 'task-1'
    store.allSteps.push({
      id: 'step-1',
      taskId: 'task-1',
      title: 'Measure wall',
      completed: false,
      createdAt: Timestamp.now(),
    })
    firestoreMocks.updateDoc.mockRejectedValueOnce(new Error('step update failed'))

    store.toggleStep('step-1')
    await Promise.resolve()
    await Promise.resolve()

    expect(store.activeSteps[0].completed).toBe(false)
    expect(store.error).toBe('step update failed')
  })

  it('reorders tasks optimistically and commits batch update to Firestore', async () => {
    const store = useTaskStore()
    const createdAt = Timestamp.now()
    store.activeView = { type: 'list', listId: 'list-1' }
    store.tasks.push(
      { id: 'task-1', listId: 'list-1', title: 'Task 1', completed: false, important: false, myDay: false, order: 0, createdAt },
      { id: 'task-2', listId: 'list-1', title: 'Task 2', completed: false, important: false, myDay: false, order: 1, createdAt },
    )

    const batchUpdate = vi.fn()
    const batchCommit = vi.fn().mockResolvedValue(undefined)
    firestoreMocks.writeBatch.mockReturnValue({
      update: batchUpdate,
      commit: batchCommit,
    })

    await store.reorderTasks('list-1', ['task-2', 'task-1'])

    expect(store.activeTasks[0].id).toBe('task-2')
    expect(store.activeTasks[1].id).toBe('task-1')
    expect(batchUpdate).toHaveBeenCalledWith(expect.anything(), { order: 0 })
    expect(batchUpdate).toHaveBeenCalledWith(expect.anything(), { order: 1 })
    expect(batchCommit).toHaveBeenCalled()
  })

  it('reorders steps within one task and commits their new order', async () => {
    const store = useTaskStore()
    store.activeTaskId = 'task-1'
    const createdAt = Timestamp.now()
    store.allSteps.push(
      { id: 'step-1', taskId: 'task-1', title: 'First', completed: false, order: 0, createdAt },
      { id: 'step-2', taskId: 'task-1', title: 'Second', completed: false, order: 1, createdAt },
      { id: 'other-step', taskId: 'task-2', title: 'Other', completed: false, order: 0, createdAt },
    )
    const batchUpdate = vi.fn()
    const batchCommit = vi.fn().mockResolvedValue(undefined)
    firestoreMocks.writeBatch.mockReturnValue({ update: batchUpdate, commit: batchCommit })

    await store.reorderSteps('task-1', ['step-2', 'step-1'])

    expect(store.activeSteps.map((step) => step.id)).toEqual(['step-2', 'step-1'])
    expect(batchUpdate).toHaveBeenCalledTimes(2)
    expect(batchUpdate).toHaveBeenCalledWith(expect.anything(), { order: 0 })
    expect(batchUpdate).toHaveBeenCalledWith(expect.anything(), { order: 1 })
    expect(batchCommit).toHaveBeenCalled()
    expect(store.allSteps.find((step) => step.id === 'other-step')?.order).toBe(0)
  })

  it('rolls back step order when Firestore batch commit fails', async () => {
    const store = useTaskStore()
    store.activeTaskId = 'task-1'
    const createdAt = Timestamp.now()
    store.allSteps.push(
      { id: 'step-1', taskId: 'task-1', title: 'First', completed: false, order: 0, createdAt },
      { id: 'step-2', taskId: 'task-1', title: 'Second', completed: false, order: 1, createdAt },
    )
    firestoreMocks.writeBatch.mockReturnValue({
      update: vi.fn(),
      commit: vi.fn().mockRejectedValue(new Error('step batch failed')),
    })

    await store.reorderSteps('task-1', ['step-2', 'step-1'])

    expect(store.activeSteps.map((step) => step.id)).toEqual(['step-1', 'step-2'])
    expect(store.error).toBe('step batch failed')
  })

  it('rolls back task order if Firestore batch commit rejects', async () => {
    const store = useTaskStore()
    const createdAt = Timestamp.now()
    store.activeView = { type: 'list', listId: 'list-1' }
    store.tasks.push(
      { id: 'task-1', listId: 'list-1', title: 'Task 1', completed: false, important: false, myDay: false, order: 0, createdAt },
      { id: 'task-2', listId: 'list-1', title: 'Task 2', completed: false, important: false, myDay: false, order: 1, createdAt },
    )

    const batchCommit = vi.fn().mockRejectedValue(new Error('batch commit error'))
    firestoreMocks.writeBatch.mockReturnValue({
      update: vi.fn(),
      commit: batchCommit,
    })

    await store.reorderTasks('list-1', ['task-2', 'task-1'])

    expect(store.activeTasks[0].id).toBe('task-1')
    expect(store.activeTasks[1].id).toBe('task-2')
    expect(store.error).toBe('batch commit error')
  })
})
