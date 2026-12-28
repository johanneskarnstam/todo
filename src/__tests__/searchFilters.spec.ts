import { describe, expect, it } from 'vitest'
import { Timestamp } from 'firebase/firestore'
import type { Task } from '@/types'
import { filterTasksForSearch } from '@/utils/searchFilters'

const createTask = ({ id, listId, ...overrides }: Partial<Task> & Pick<Task, 'id' | 'listId'>): Task => ({
  id,
  listId,
  title: overrides.title ?? id,
  completed: overrides.completed ?? false,
  important: overrides.important ?? false,
  myDay: overrides.myDay ?? false,
  createdAt: overrides.createdAt ?? Timestamp.fromMillis(0),
  ...overrides,
})

describe('filterTasksForSearch', () => {
  it('combines list and task status filters', () => {
    const tasks = [
      createTask({ id: 'todo-in-list', listId: 'list-1' }),
      createTask({ id: 'done-in-list', listId: 'list-1', status: 'completed', completed: true }),
      createTask({ id: 'todo-in-other-list', listId: 'list-2' }),
    ]

    expect(filterTasksForSearch(tasks, {
      listId: 'list-1',
      status: 'todo',
      dueDate: 'all',
    }).map((task) => task.id)).toEqual(['todo-in-list'])
  })

  it('filters due dates relative to the current local day', () => {
    const today = new Date(2026, 11, 28, 12)
    const tasks = [
      createTask({ id: 'overdue', listId: 'list-1', dueDate: '2026-12-27' }),
      createTask({ id: 'today', listId: 'list-1', dueDate: '2026-12-28T18:00' }),
      createTask({ id: 'upcoming', listId: 'list-1', dueDate: '2026-12-29' }),
      createTask({ id: 'no-date', listId: 'list-1' }),
    ]
    const filters = { listId: 'all', status: 'all' as const }

    expect(filterTasksForSearch(tasks, { ...filters, dueDate: 'overdue' }, today).map((task) => task.id)).toEqual(['overdue'])
    expect(filterTasksForSearch(tasks, { ...filters, dueDate: 'today' }, today).map((task) => task.id)).toEqual(['today'])
    expect(filterTasksForSearch(tasks, { ...filters, dueDate: 'upcoming' }, today).map((task) => task.id)).toEqual(['upcoming'])
    expect(filterTasksForSearch(tasks, { ...filters, dueDate: 'noDate' }, today).map((task) => task.id)).toEqual(['no-date'])
  })

  it('uses the local calendar day for timestamp due dates', () => {
    const dueDate = new Date(2026, 11, 28, 8)
    const task = createTask({
      id: 'timestamp-today',
      listId: 'list-1',
      dueDate: Timestamp.fromDate(dueDate),
    })

    expect(filterTasksForSearch([task], {
      listId: 'all',
      status: 'all',
      dueDate: 'today',
    }, new Date(2026, 11, 28, 20))).toEqual([task])
  })
})
