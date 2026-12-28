import { Timestamp } from 'firebase/firestore'
import type { Folder, List, Task, Step, TaskPriority, TaskReminder, TaskStatus } from '@/types'
import type { TaskSortPreference, ThemePreference } from '@/composables/usePreferences'
import { normalizeTags } from '@/utils/taskTags'
import { isTaskPriority, isImportantPriority } from '@/utils/taskPriority'
import { normalizeSingleReminder } from '@/utils/taskNormalization'

export interface BackupPreferences {
  theme: ThemePreference
  notifications: boolean
  taskSort: TaskSortPreference
  confirmDeletes: boolean
}

export interface TaskBackupSnapshot {
  preferences: BackupPreferences
  folders: Folder[]
  lists: List[]
  tasks: Task[]
  steps: Step[]
}

export interface ParsedTaskBackup extends Omit<TaskBackupSnapshot, 'preferences'> {
  formatVersion: 3
  exportedAt?: string
  preferences?: Partial<BackupPreferences>
}

type JsonObject = Record<string, unknown>

const isObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

const readString = (value: unknown, field: string): string => {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`${field} måste vara text.`)
  }
  return value.trim()
}

const readOptionalString = (value: JsonObject, field: string): string | undefined => {
  if (!(field in value)) return undefined
  return readString(value[field], field)
}

const readOptionalBoolean = (value: JsonObject, field: string): boolean | undefined => {
  if (!(field in value)) return undefined
  if (typeof value[field] !== 'boolean') throw new Error(`${field} måste vara true eller false.`)
  return value[field]
}

const readOptionalNumber = (value: JsonObject, field: string): number | undefined => {
  if (!(field in value)) return undefined
  if (!isFiniteNumber(value[field])) throw new Error(`${field} måste vara ett giltigt tal.`)
  return value[field]
}

const readTimestamp = (value: unknown, field: string): Timestamp => {
  if (typeof value === 'number' && Number.isFinite(value)) return Timestamp.fromMillis(value)
  if (typeof value === 'string') {
    const milliseconds = Date.parse(value)
    if (Number.isFinite(milliseconds)) return Timestamp.fromMillis(milliseconds)
  }
  if (
    isObject(value) &&
    (value.type === undefined || value.type === 'firestore/timestamp/1.0') &&
    typeof value.seconds === 'number' &&
    Number.isInteger(value.seconds) &&
    typeof value.nanoseconds === 'number' &&
    Number.isInteger(value.nanoseconds) &&
    value.nanoseconds >= 0 &&
    value.nanoseconds < 1_000_000_000
  ) {
    return new Timestamp(value.seconds, value.nanoseconds)
  }
  throw new Error(`${field} saknar ett giltigt datum.`)
}

const serializeTimestamp = (value: Timestamp) => ({
  type: 'firestore/timestamp/1.0',
  seconds: value.seconds,
  nanoseconds: value.nanoseconds,
})

const serializeDateValue = (value: Task['dueDate']) =>
  value instanceof Timestamp ? serializeTimestamp(value) : value

const parseDueDate = (value: unknown): Task['dueDate'] => {
  if (typeof value !== 'string') return readTimestamp(value, 'dueDate')

  const match = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?)?$/.exec(value)
  if (!match?.[1] || !match[2] || !match[3]) throw new Error('dueDate har ett ogiltigt format.')

  const date = new Date(`${match[1]}-${match[2]}-${match[3]}T00:00:00.000Z`)
  if (
    Number.isNaN(date.getTime()) ||
    date.toISOString().slice(0, 10) !== `${match[1]}-${match[2]}-${match[3]}` ||
    (match[4] !== undefined && Number(match[4]) > 23) ||
    (match[5] !== undefined && Number(match[5]) > 59) ||
    (match[6] !== undefined && Number(match[6]) > 59)
  ) {
    throw new Error('dueDate har ett ogiltigt datum eller klockslag.')
  }
  return value
}

const parsePreferences = (value: unknown): Partial<BackupPreferences> => {
  if (!isObject(value)) throw new Error('preferences måste vara ett objekt.')

  const theme = value.theme
  const taskSort = value.taskSort
  const notifications = value.notifications
  const confirmDeletes = value.confirmDeletes
  if (theme !== undefined && theme !== 'light' && theme !== 'dark' && theme !== 'system') {
    throw new Error('preferences.theme har ett ogiltigt värde.')
  }
  if (taskSort !== undefined && taskSort !== 'manual' && taskSort !== 'created' && taskSort !== 'dueDate' && taskSort !== 'priority') {
    throw new Error('preferences.taskSort har ett ogiltigt värde.')
  }
  if ((notifications !== undefined && typeof notifications !== 'boolean') ||
    (confirmDeletes !== undefined && typeof confirmDeletes !== 'boolean')) {
    throw new Error('preferences innehåller ett ogiltigt booleskt värde.')
  }
  return {
    ...(theme !== undefined ? { theme } : {}),
    ...(taskSort !== undefined ? { taskSort } : {}),
    ...(notifications !== undefined ? { notifications } : {}),
    ...(confirmDeletes !== undefined ? { confirmDeletes } : {}),
  }
}

const parseReminder = (value: unknown, index: number): TaskReminder => {
  const reminder = normalizeSingleReminder(value)
  if (!reminder) throw new Error(`Påminnelse ${index + 1} är ogiltig.`)

  if (reminder.mode === 'absolute') {
    if (!/^(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}(?::\d{2})?$/.test(reminder.at)) {
      throw new Error(`Påminnelse ${index + 1} saknar ett giltigt datum och klockslag.`)
    }
    parseDueDate(reminder.at)
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: reminder.timeZone }).format()
    } catch {
      throw new Error(`Påminnelse ${index + 1} har en ogiltig tidszon.`)
    }
  } else if (reminder.offsetMinutes < 0) {
    throw new Error(`Påminnelse ${index + 1} har ett ogiltigt intervall.`)
  }

  return reminder
}

const parseTaskPriority = (value: unknown, fallback: TaskPriority): TaskPriority => {
  if (value === undefined) return fallback
  if (!isTaskPriority(value)) throw new Error('priority har ett ogiltigt värde.')
  return value
}

const parseTaskStatus = (value: unknown): TaskStatus | undefined => {
  if (value === undefined) return undefined
  if (value !== 'todo' && value !== 'inProgress' && value !== 'completed') {
    throw new Error('status har ett ogiltigt värde.')
  }
  return value
}

const parseStringArray = (value: unknown, field: string): string[] => {
  if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) {
    throw new Error(`${field} måste vara en lista med texter.`)
  }
  return value
}

const parseExternalUrls = (row: JsonObject): { externalUrls?: string[]; externalUrl?: string } => {
  const legacyUrl = readOptionalString(row, 'externalUrl')
  const urls = 'externalUrls' in row ? parseStringArray(row.externalUrls, 'externalUrls') : []
  const uniqueUrls = [...new Set([...urls, ...(legacyUrl ? [legacyUrl] : [])])]

  for (const value of uniqueUrls) {
    let url: URL
    try {
      url = new URL(value)
    } catch {
      throw new Error('externalUrls innehåller en ogiltig URL.')
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new Error('externalUrls får bara innehålla http- eller https-länkar.')
    }
  }

  return uniqueUrls.length ? { externalUrls: uniqueUrls } : {}
}

export const serializeTaskBackup = (
  snapshot: TaskBackupSnapshot,
  exportedAt = new Date(),
): string => JSON.stringify({
  formatVersion: 3,
  exportedAt: exportedAt.toISOString(),
  preferences: snapshot.preferences,
  folders: snapshot.folders,
  lists: snapshot.lists.map((list) => ({
    ...list,
    createdAt: serializeTimestamp(list.createdAt),
  })),
  tasks: snapshot.tasks.map((task) => ({
    ...task,
    ...(task.dueDate ? { dueDate: serializeDateValue(task.dueDate) } : {}),
    createdAt: serializeTimestamp(task.createdAt),
  })),
  steps: snapshot.steps.map((step) => ({
    ...step,
    createdAt: serializeTimestamp(step.createdAt),
  })),
}, null, 2)

export const parseTaskBackup = (value: unknown): ParsedTaskBackup => {
  if (!isObject(value)) throw new Error('Säkerhetskopian måste vara ett JSON-objekt.')
  if (value.formatVersion !== undefined && value.formatVersion !== 2 && value.formatVersion !== 3) {
    throw new Error('Säkerhetskopian har en version som inte stöds.')
  }
  if (!Array.isArray(value.lists) || !Array.isArray(value.tasks)) {
    throw new Error('Säkerhetskopian måste innehålla listor och uppgifter.')
  }
  const foldersInput = value.folders ?? []
  const stepsInput = value.steps ?? []
  if (!Array.isArray(foldersInput) || !Array.isArray(stepsInput)) {
    throw new Error('folders och steps måste vara listor.')
  }
  if ('exportedAt' in value && typeof value.exportedAt !== 'string') {
    throw new Error('exportedAt måste vara text.')
  }

  const preferences = value.preferences === undefined ? undefined : parsePreferences(value.preferences)

  const folderIds = new Set<string>()
  const folders = foldersInput.map((item, index): Folder => {
    if (!isObject(item)) throw new Error(`Mapp ${index + 1} måste vara ett objekt.`)
    const id = readString(item.id, `Mapp ${index + 1}: id`)
    const name = readString(item.name, `Mapp ${index + 1}: name`)
    if (folderIds.has(id)) throw new Error(`Mapp-id:t ${id} förekommer flera gånger.`)
    folderIds.add(id)
    return { id, name, order: readOptionalNumber(item, 'order') ?? index }
  })

  const listIds = new Set<string>()
  const lists = value.lists.map((item, index): List => {
    if (!isObject(item)) throw new Error(`Lista ${index + 1} måste vara ett objekt.`)
    const id = readString(item.id, `Lista ${index + 1}: id`)
    const name = readString(item.name, `Lista ${index + 1}: name`)
    if (listIds.has(id)) throw new Error(`List-id:t ${id} förekommer flera gånger.`)
    listIds.add(id)
    const folderId = readOptionalString(item, 'folderId')
    if (folderId && !folderIds.has(folderId)) throw new Error(`Lista ${name} hänvisar till en okänd mapp.`)
    const icon = readOptionalString(item, 'icon') ?? 'list'
    const order = readOptionalNumber(item, 'order') ?? index
    const createdAt = item.createdAt === undefined ? Timestamp.now() : readTimestamp(item.createdAt, `Lista ${name}: createdAt`)
    const sortMode = item.sortMode
    if (sortMode !== undefined && !['manual', 'created', 'createdDesc', 'dueDate', 'priority'].includes(String(sortMode))) {
      throw new Error(`Lista ${name} har ett ogiltigt sortMode.`)
    }
    const viewMode = item.viewMode
    if (viewMode !== undefined && viewMode !== 'detailed' && viewMode !== 'compact') {
      throw new Error(`Lista ${name} har ett ogiltigt viewMode.`)
    }
    const taskStatusMode = item.taskStatusMode
    if (taskStatusMode !== undefined && taskStatusMode !== 'binary' && taskStatusMode !== 'threeStep') {
      throw new Error(`Lista ${name} har ett ogiltigt taskStatusMode.`)
    }

    return {
      id,
      name,
      icon,
      order,
      createdAt,
      ...(folderId ? { folderId } : {}),
      ...(readOptionalString(item, 'themeColor') ? { themeColor: readOptionalString(item, 'themeColor') } : {}),
      ...(sortMode ? { sortMode: sortMode as List['sortMode'] } : {}),
      ...(readOptionalBoolean(item, 'newTasksFirst') !== undefined ? { newTasksFirst: readOptionalBoolean(item, 'newTasksFirst') } : {}),
      ...(readOptionalBoolean(item, 'showCompletedTasks') !== undefined ? { showCompletedTasks: readOptionalBoolean(item, 'showCompletedTasks') } : {}),
      ...(readOptionalBoolean(item, 'archiveCompletedTasks') !== undefined ? { archiveCompletedTasks: readOptionalBoolean(item, 'archiveCompletedTasks') } : {}),
      ...(readOptionalBoolean(item, 'confirmDeletes') !== undefined ? { confirmDeletes: readOptionalBoolean(item, 'confirmDeletes') } : {}),
      ...(readOptionalBoolean(item, 'showStepsByDefault') !== undefined ? { showStepsByDefault: readOptionalBoolean(item, 'showStepsByDefault') } : {}),
      ...(viewMode ? { viewMode } : {}),
      ...(taskStatusMode ? { taskStatusMode } : {}),
    }
  })
  if (!listIds.has('__default__')) listIds.add('__default__')

  const taskIds = new Set<string>()
  const taskRows = value.tasks.map((item, index) => {
    if (!isObject(item)) throw new Error(`Uppgift ${index + 1} måste vara ett objekt.`)
    const id = readString(item.id, `Uppgift ${index + 1}: id`)
    const listId = readString(item.listId, `Uppgift ${index + 1}: listId`)
    const title = readString(item.title, `Uppgift ${index + 1}: title`)
    if (taskIds.has(id)) throw new Error(`Uppgifts-id:t ${id} förekommer flera gånger.`)
    taskIds.add(id)
    if (!listIds.has(listId)) throw new Error(`Uppgift ${title} hänvisar till en okänd lista.`)

    const completed = readOptionalBoolean(item, 'completed') ?? item.status === 'completed'
    const status = parseTaskStatus(item.status) ?? (completed ? 'completed' : 'todo')
    if (completed !== (status === 'completed')) {
      throw new Error(`Uppgift ${title} har motstridiga completed- och statusvärden.`)
    }
    const important = readOptionalBoolean(item, 'important')
    const priority = parseTaskPriority(item.priority, important ? 'high' : 'normal')
    if (important !== undefined && important !== isImportantPriority(priority)) {
      throw new Error(`Uppgift ${title} har motstridiga important- och priority-värden.`)
    }
    const dueDate = item.dueDate === undefined ? undefined : parseDueDate(item.dueDate)
    const dueTimeZone = readOptionalString(item, 'dueTimeZone')
    if (item.note !== undefined && typeof item.note !== 'string') {
      throw new Error(`Uppgift ${title}: note måste vara text.`)
    }
    const note = typeof item.note === 'string' ? item.note : undefined
    const tags = item.tags === undefined ? undefined : normalizeTags(parseStringArray(item.tags, `Uppgift ${title}: tags`))
    const remindersValue = item.reminders ?? (item.reminder == null ? [] : [item.reminder])
    if (!Array.isArray(remindersValue)) throw new Error(`Uppgift ${title}: reminders måste vara en lista.`)
    const reminders = remindersValue.map((reminder, reminderIndex) => parseReminder(reminder, reminderIndex))
    const external = parseExternalUrls(item)
    const relatedTaskIds = item.relatedTaskIds === undefined
      ? undefined
      : parseStringArray(item.relatedTaskIds, `Uppgift ${title}: relatedTaskIds`)

    return {
      id,
      listId,
      title,
      completed,
      status,
      important: important ?? isImportantPriority(priority),
      priority,
      myDay: readOptionalBoolean(item, 'myDay') ?? false,
      ...(dueDate !== undefined ? { dueDate } : {}),
      ...(dueTimeZone ? { dueTimeZone } : {}),
      ...(item.createdAt !== undefined ? { createdAt: readTimestamp(item.createdAt, `Uppgift ${title}: createdAt`) } : { createdAt: Timestamp.now() }),
      ...(readOptionalNumber(item, 'order') !== undefined ? { order: readOptionalNumber(item, 'order') } : {}),
      ...(readOptionalBoolean(item, 'archived') !== undefined ? { archived: readOptionalBoolean(item, 'archived') } : {}),
      ...(note !== undefined ? { note } : {}),
      ...(tags !== undefined ? { tags } : {}),
      reminders,
      ...external,
      ...(relatedTaskIds ? { relatedTaskIds } : {}),
    } satisfies Task
  })

  const tasks = taskRows.map((task) => {
    for (const linkedTaskId of task.relatedTaskIds ?? []) {
      if (linkedTaskId === task.id || !taskIds.has(linkedTaskId)) {
        throw new Error(`Uppgift ${task.title} hänvisar till en ogiltig relaterad uppgift.`)
      }
    }
    return task
  })

  const steps = stepsInput.map((item, index): Step => {
    if (!isObject(item)) throw new Error(`Delsteg ${index + 1} måste vara ett objekt.`)
    const taskId = readString(item.taskId, `Delsteg ${index + 1}: taskId`)
    const title = readString(item.title, `Delsteg ${index + 1}: title`)
    if (!taskIds.has(taskId)) throw new Error(`Delsteg ${title} hänvisar till en okänd uppgift.`)
    return {
      id: typeof item.id === 'string' && item.id.trim() ? item.id : `backup-step-${index}`,
      taskId,
      title,
      completed: readOptionalBoolean(item, 'completed') ?? false,
      createdAt: item.createdAt === undefined ? Timestamp.now() : readTimestamp(item.createdAt, `Delsteg ${title}: createdAt`),
      ...(readOptionalNumber(item, 'order') !== undefined ? { order: readOptionalNumber(item, 'order') } : {}),
    }
  })

  const exportedAt = typeof value.exportedAt === 'string' ? value.exportedAt : undefined
  if (value.exportedAt !== undefined && (!exportedAt || !Number.isFinite(Date.parse(exportedAt)))) {
    throw new Error('exportedAt har ett ogiltigt datum.')
  }
  return {
    formatVersion: 3,
    ...(exportedAt ? { exportedAt } : {}),
    ...(preferences ? { preferences } : {}),
    folders,
    lists,
    tasks,
    steps,
  }
}
