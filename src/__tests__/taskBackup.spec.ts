import { describe, expect, it } from 'vitest'
import { Timestamp } from 'firebase/firestore'
import type { TaskBackupSnapshot } from '@/utils/taskBackup'
import { parseTaskBackup, serializeTaskBackup } from '@/utils/taskBackup'

describe('task backup serialization', () => {
  it('round-trips timestamps and all supported task metadata', () => {
    const createdAt = new Timestamp(1_765_000_000, 123_000_000)
    const dueDate = new Timestamp(1_766_000_000, 456_000_000)
    const snapshot: TaskBackupSnapshot = {
      preferences: {
        theme: 'dark',
        notifications: false,
        taskSort: 'priority',
        confirmDeletes: false,
      },
      folders: [{ id: 'folder-1', name: 'Projekt', order: 2 }],
      lists: [{
        id: 'list-1',
        folderId: 'folder-1',
        name: 'Release',
        icon: 'star',
        order: 3,
        createdAt,
        themeColor: '#2564cf',
        sortMode: 'dueDate',
        newTasksFirst: false,
        showCompletedTasks: false,
        archiveCompletedTasks: true,
        confirmDeletes: false,
        showStepsByDefault: false,
        viewMode: 'compact',
        taskStatusMode: 'threeStep',
      }],
      tasks: [
        {
          id: 'task-1',
          listId: 'list-1',
          title: 'Förbered release',
          completed: false,
          status: 'inProgress',
          important: true,
          priority: 'urgent',
          myDay: true,
          dueDate,
          dueTimeZone: 'Europe/Stockholm',
          reminders: [
            { mode: 'relative', offsetMinutes: 60 },
            { mode: 'absolute', at: '2027-01-02T09:00', timeZone: 'Europe/Stockholm' },
          ],
          note: '',
          externalUrls: ['https://example.com/plan'],
          relatedTaskIds: ['task-2'],
          tags: ['arbete'],
          createdAt,
          order: 4,
          archived: false,
        },
        {
          id: 'task-2',
          listId: 'list-1',
          title: 'Granska release',
          completed: true,
          status: 'completed',
          important: false,
          priority: 'normal',
          myDay: false,
          createdAt,
        },
      ],
      steps: [{
        id: 'step-1',
        taskId: 'task-1',
        title: 'Kör tester',
        completed: true,
        createdAt,
        order: 1,
      }],
    }

    const parsed = parseTaskBackup(JSON.parse(serializeTaskBackup(snapshot, new Date('2026-12-28T00:00:00Z'))))

    expect(parsed.preferences).toEqual(snapshot.preferences)
    expect(parsed.folders).toEqual(snapshot.folders)
    expect(parsed.lists[0]?.createdAt.isEqual(createdAt)).toBe(true)
    expect(parsed.tasks[0]).toMatchObject({
      ...snapshot.tasks[0],
      dueDate,
    })
    expect(parsed.tasks[0]?.createdAt.isEqual(createdAt)).toBe(true)
    expect(parsed.steps[0]?.createdAt.isEqual(createdAt)).toBe(true)
  })

  it('reads legacy backups with Timestamp JSON and a single reminder', () => {
    const parsed = parseTaskBackup({
      formatVersion: 2,
      lists: [{ id: '__default__', name: 'Att göra' }],
      tasks: [{
        id: 'task-1',
        listId: '__default__',
        title: 'Äldre uppgift',
        completed: false,
        important: true,
        myDay: false,
        dueDate: { type: 'firestore/timestamp/1.0', seconds: 1_766_000_000, nanoseconds: 0 },
        createdAt: { type: 'firestore/timestamp/1.0', seconds: 1_765_000_000, nanoseconds: 0 },
        reminder: { offsetMinutes: 60 },
      }],
    })

    expect(parsed.tasks[0]?.reminders).toEqual([{ mode: 'relative', offsetMinutes: 60 }])
    expect(parsed.tasks[0]?.dueDate).toBeInstanceOf(Timestamp)
    expect(parsed.preferences).toBeUndefined()
  })

  it('rejects unsupported versions and invalid references before restore', () => {
    expect(() => parseTaskBackup({ formatVersion: 4, lists: [], tasks: [] }))
      .toThrow('Säkerhetskopian har en version som inte stöds.')

    expect(() => parseTaskBackup({
      formatVersion: 2,
      folders: [{ id: 'folder-1', name: 'Ska inte skapas' }],
      lists: [{ id: 'list-1', name: 'Lista', folderId: 'folder-1' }],
      tasks: [{ id: 'task-1', listId: 'list-1', title: 'Uppgift', relatedTaskIds: ['saknas'] }],
    })).toThrow('Uppgift Uppgift hänvisar till en ogiltig relaterad uppgift.')
  })

  it('rejects malformed list and step references before returning parsed data', () => {
    expect(() => parseTaskBackup({
      formatVersion: 3,
      folders: [],
      lists: [{ id: 'list-1', name: 'Lista', folderId: 'missing-folder' }],
      tasks: [],
    })).toThrow('Lista Lista hänvisar till en okänd mapp.')

    expect(() => parseTaskBackup({
      formatVersion: 3,
      lists: [{ id: 'list-1', name: 'Lista' }],
      tasks: [{ id: 'task-1', listId: 'list-1', title: 'Uppgift' }],
      steps: [{ taskId: 'missing-task', title: 'Delsteg' }],
    })).toThrow('Delsteg Delsteg hänvisar till en okänd uppgift.')
  })
})
