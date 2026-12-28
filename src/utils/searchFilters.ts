import type { Task, TaskStatus } from '@/types'
import { getTaskStatus } from '@/utils/taskStatus'

export type SearchStatusFilter = 'all' | TaskStatus
export type SearchDueDateFilter = 'all' | 'overdue' | 'today' | 'upcoming' | 'noDate'

export interface SearchTaskFilters {
  listId: string
  status: SearchStatusFilter
  dueDate: SearchDueDateFilter
}

const localDateKey = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

const taskDueDateKey = (task: Task): string | null => {
  if (!task.dueDate) return null
  if (typeof task.dueDate === 'string') return task.dueDate.slice(0, 10)
  return localDateKey(task.dueDate.toDate())
}

export const filterTasksForSearch = (
  tasks: Task[],
  filters: SearchTaskFilters,
  now = new Date(),
): Task[] => {
  const todayKey = localDateKey(now)

  return tasks.filter((task) => {
    if (filters.listId !== 'all' && task.listId !== filters.listId) return false
    if (filters.status !== 'all' && getTaskStatus(task) !== filters.status) return false

    if (filters.dueDate === 'all') return true

    const dueDateKey = taskDueDateKey(task)
    if (filters.dueDate === 'noDate') return dueDateKey === null
    if (dueDateKey === null) return false
    if (filters.dueDate === 'overdue') return dueDateKey < todayKey
    if (filters.dueDate === 'today') return dueDateKey === todayKey
    return dueDateKey > todayKey
  })
}
