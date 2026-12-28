<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { Check } from '@lucide/vue'
import { useRoute, useRouter } from 'vue-router'
import TodoHeader from '@/components/TodoHeader.vue'
import TaskPriorityFilter from '@/components/TaskPriorityFilter.vue'
import { useTheme } from '@/composables/useTheme'
import { useListStore } from '@/stores/listStore'
import { useTaskStore } from '@/stores/taskStore'
import { isTaskCompleted } from '@/utils/taskStatus'
import { countTaskPriorities, filterTasksByPriority, getTaskPriority, taskPriorityLabel } from '@/utils/taskPriority'
import { filterTasksForSearch } from '@/utils/searchFilters'
import type { SearchDueDateFilter, SearchStatusFilter } from '@/utils/searchFilters'
import type { TaskPriorityFilterValue } from '@/types'

const route = useRoute()
const router = useRouter()
const listStore = useListStore()
const taskStore = useTaskStore()
const { isDark, toggleTheme } = useTheme()
const priorityFilter = ref<TaskPriorityFilterValue>('all')

const query = computed(() => typeof route.query.q === 'string' ? route.query.q : '')
const normalizedQuery = computed(() => query.value.trim().toLocaleLowerCase('sv-SE'))
const taskListName = (listId: string) => listStore.lists.find((list) => list.id === listId)?.name ?? 'Okänd lista'

const routeQueryValue = (key: 'q' | 'status' | 'list' | 'due') =>
  typeof route.query[key] === 'string' ? route.query[key] : ''
const updateRouteQuery = (key: 'q' | 'status' | 'list' | 'due', value: string) => {
  const nextQuery = { ...route.query }
  if (!value || (key !== 'q' && value === 'all')) delete nextQuery[key]
  else nextQuery[key] = value
  void router.replace({ name: 'search', query: nextQuery })
}
const isStatusFilter = (value: string): value is SearchStatusFilter =>
  value === 'all' || value === 'todo' || value === 'inProgress' || value === 'completed'
const isDueDateFilter = (value: string): value is SearchDueDateFilter =>
  value === 'all' || value === 'overdue' || value === 'today' || value === 'upcoming' || value === 'noDate'

const statusFilter = computed<SearchStatusFilter>({
  get: () => {
    const value = routeQueryValue('status')
    return isStatusFilter(value) ? value : 'all'
  },
  set: (value) => updateRouteQuery('status', value),
})
const listFilter = computed({
  get: () => {
    const value = routeQueryValue('list')
    return listStore.lists.some((list) => list.id === value) ? value : 'all'
  },
  set: (value: string) => updateRouteQuery('list', value),
})
const dueDateFilter = computed<SearchDueDateFilter>({
  get: () => {
    const value = routeQueryValue('due')
    return isDueDateFilter(value) ? value : 'all'
  },
  set: (value) => updateRouteQuery('due', value),
})
const hasActiveFilters = computed(() =>
  statusFilter.value !== 'all' || listFilter.value !== 'all' || dueDateFilter.value !== 'all',
)

const matchingStepsByTaskId = computed(() => {
  const matches = new Map<string, string[]>()
  if (!normalizedQuery.value) return matches

  for (const step of taskStore.allSteps) {
    if (!step.title.toLocaleLowerCase('sv-SE').includes(normalizedQuery.value)) continue
    const taskMatches = matches.get(step.taskId) ?? []
    taskMatches.push(step.title)
    matches.set(step.taskId, taskMatches)
  }
  return matches
})
const matchingStepTitles = (taskId: string) => matchingStepsByTaskId.value.get(taskId)?.join(', ')

const filterableTasks = computed(() => {
  if (!normalizedQuery.value) return hasActiveFilters.value ? taskStore.tasks : []
  return taskStore.tasks.filter((task) => {
    const searchableText = [
      task.title,
      task.note ?? '',
      ...(task.tags ?? []),
      taskListName(task.listId),
    ].join(' ').toLocaleLowerCase('sv-SE')
    return searchableText.includes(normalizedQuery.value) || matchingStepsByTaskId.value.has(task.id)
  })
})
const structurallyFilteredTasks = computed(() => filterTasksForSearch(filterableTasks.value, {
  listId: listFilter.value,
  status: statusFilter.value,
  dueDate: dueDateFilter.value,
}))
const matchingTasks = computed(() => filterTasksByPriority(structurallyFilteredTasks.value, priorityFilter.value))
const matchingTaskPriorityCounts = computed(() => countTaskPriorities(structurallyFilteredTasks.value))

const matchingLists = computed(() => {
  if (!normalizedQuery.value) return []
  return listStore.lists.filter((list) => list.name.toLocaleLowerCase('sv-SE').includes(normalizedQuery.value))
})

const matchingTags = computed(() => {
  if (!normalizedQuery.value) return []
  return [...new Set(taskStore.tasks.flatMap((task) => task.tags ?? []))]
    .filter((tag) => tag.toLocaleLowerCase('sv-SE').includes(normalizedQuery.value))
})

const updateSearch = (value: string) => {
  updateRouteQuery('q', value)
}

const closeSearch = () => {
  void router.push({ name: 'home' })
}

const openTaskList = (listId: string) => {
  listStore.selectList(listId)
  taskStore.setListView(listId)
  void router.push({ name: 'list', params: { listId } })
}

const openTask = (taskId: string) => {
  void router.push({ name: 'task', params: { taskId } })
}

const openTag = (tag: string) => {
  taskStore.setTagView(tag)
  void router.push({ name: 'tag', params: { tag } })
}

onMounted(async () => {
  await Promise.all([listStore.fetchLists(), taskStore.fetchTasks()])
})
</script>

<template>
  <div class="flex h-screen flex-col bg-[#faf9f8] text-slate-800 dark:bg-slate-950 dark:text-slate-100" :class="{ dark: isDark }">
    <TodoHeader
      :is-dark="isDark"
      :is-sidebar-open="false"
      :is-saving="taskStore.isSaving || listStore.isSaving"
      :search-open="true"
      :search-query="query"
      :show-menu="false"
      @toggle-theme="toggleTheme"
      @go-home="closeSearch"
      @open-search="undefined"
      @close-search="closeSearch"
      @update-search="updateSearch"
    />

    <main class="min-h-0 flex-1 overflow-y-auto bg-[#faf9f8] dark:bg-slate-950">
      <div class="mx-auto w-full max-w-4xl px-4 pb-12 pt-8 sm:px-8 lg:px-12">
        <div class="flex items-end justify-between gap-4">
          <div>
            <p class="text-xs font-semibold uppercase tracking-wide text-[#2564cf] dark:text-blue-400">Sökresultat</p>
            <h1 class="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">{{ query ? `Resultat för “${query}”` : 'Sök i To Do' }}</h1>
          </div>
          <span v-if="query || hasActiveFilters" class="text-sm text-slate-500 dark:text-slate-400">{{ matchingTasks.length }} uppgifter</span>
        </div>

        <div class="mt-5 grid gap-3 sm:grid-cols-3">
          <label class="grid gap-1 text-xs font-medium text-slate-600 dark:text-slate-300">
            Lista
            <select v-model="listFilter" aria-label="Filtrera på lista" class="min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-900">
              <option value="all">Alla listor</option>
              <option v-for="list in listStore.lists" :key="list.id" :value="list.id">{{ list.name }}</option>
            </select>
          </label>
          <label class="grid gap-1 text-xs font-medium text-slate-600 dark:text-slate-300">
            Status
            <select v-model="statusFilter" aria-label="Filtrera på status" class="min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-900">
              <option value="all">Alla statusar</option>
              <option value="todo">Att göra</option>
              <option value="inProgress">Pågår</option>
              <option value="completed">Slutförd</option>
            </select>
          </label>
          <label class="grid gap-1 text-xs font-medium text-slate-600 dark:text-slate-300">
            Förfallodatum
            <select v-model="dueDateFilter" aria-label="Filtrera på förfallodatum" class="min-h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-900">
              <option value="all">Alla datum</option>
              <option value="overdue">Försenade</option>
              <option value="today">Idag</option>
              <option value="upcoming">Kommande</option>
              <option value="noDate">Utan datum</option>
            </select>
          </label>
        </div>

        <TaskPriorityFilter
          v-if="structurallyFilteredTasks.length"
          v-model="priorityFilter"
          class="mt-5"
          :counts="matchingTaskPriorityCounts"
          :total="structurallyFilteredTasks.length"
        />

        <p v-if="!query && !hasActiveFilters" class="mt-10 rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400">Börja skriva eller välj filter för att söka bland uppgifter, delsteg, taggar och listor.</p>
        <p v-else-if="!matchingTasks.length && !matchingLists.length && !matchingTags.length" class="mt-10 rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400">Inga matchande resultat.</p>

        <section v-if="matchingTasks.length" class="mt-7" aria-labelledby="search-tasks-heading">
          <h2 id="search-tasks-heading" class="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Uppgifter</h2>
          <div class="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-700 dark:bg-slate-900">
            <button v-for="task in matchingTasks" :key="task.id" class="flex min-h-14 w-full items-center gap-3 border-b border-slate-200 px-4 py-2 text-left transition last:border-b-0 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800" type="button" @click="openTask(task.id)">
              <span class="grid size-6 shrink-0 place-items-center rounded-full border" :class="isTaskCompleted(task) ? 'border-[#2564cf] bg-[#2564cf] text-white' : 'border-slate-400 text-transparent'"><Check v-if="isTaskCompleted(task)" :size="14" aria-hidden="true" /></span>
              <span class="min-w-0 flex-1">
                <span class="block truncate text-sm" :class="{ 'text-slate-400 line-through dark:text-slate-500': isTaskCompleted(task) }">{{ task.title }}</span>
                <span class="block truncate text-xs text-slate-500 dark:text-slate-400">{{ taskListName(task.listId) }} · {{ taskPriorityLabel(getTaskPriority(task)) }} prioritet<span v-if="task.tags?.length"> · #{{ task.tags.join(' #') }}</span><span v-if="matchingStepTitles(task.id)"> · Delsteg: {{ matchingStepTitles(task.id) }}</span></span>
              </span>
            </button>
          </div>
        </section>

        <section v-if="matchingLists.length" class="mt-7" aria-labelledby="search-lists-heading">
          <h2 id="search-lists-heading" class="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Listor</h2>
          <div class="flex flex-wrap gap-2">
            <button v-for="list in matchingLists" :key="list.id" class="rounded-full border border-slate-200 bg-white px-3 py-1.5 text-sm transition hover:border-[#2564cf] hover:text-[#2564cf] dark:border-slate-700 dark:bg-slate-900 dark:hover:border-blue-400 dark:hover:text-blue-300" type="button" @click="openTaskList(list.id)">{{ list.name }}</button>
          </div>
        </section>

        <section v-if="matchingTags.length" class="mt-7" aria-labelledby="search-tags-heading">
          <h2 id="search-tags-heading" class="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Taggar</h2>
          <div class="flex flex-wrap gap-2">
            <button v-for="tag in matchingTags" :key="tag" class="rounded-full border border-sky-200 bg-sky-50 px-3 py-1.5 text-sm text-sky-700 transition hover:bg-sky-100 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-300" type="button" @click="openTag(tag)">#{{ tag }}</button>
          </div>
        </section>
      </div>
    </main>
  </div>
</template>
