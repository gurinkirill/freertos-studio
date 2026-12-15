export type ResourceKind = 'task' | 'queue' | 'semaphore' | 'mutex' | 'timer'
export type Resource = { id: string; kind: ResourceKind; name: string; detail: string; x: number; y: number; code?: string; priority?: number; core?: number | null }
export type Link = { id: string; source: string; target: string; label: string }

export const kindMeta: Record<ResourceKind, { label: string; icon: string; color: string; api: string }> = {
  task: { label: 'Задача', icon: '◉', color: '#b7ed76', api: 'xTaskCreate' },
  queue: { label: 'Очередь', icon: '▤', color: '#8ac8ff', api: 'xQueueCreate' },
  semaphore: { label: 'Семафор', icon: '⇄', color: '#d3a6ff', api: 'xSemaphoreCreateBinary' },
  mutex: { label: 'Мьютекс', icon: '⌑', color: '#ffb56b', api: 'xSemaphoreCreateMutex' },
  timer: { label: 'Таймер', icon: '◷', color: '#ff8791', api: 'xTimerCreate' },
}

const starter = `#include <Arduino.h>\n#include <freertos/FreeRTOS.h>\n#include <freertos/task.h>\n#include <freertos/queue.h>\n#include <freertos/semphr.h>\n#include <freertos/timers.h>\n\nQueueHandle_t sensorQueue;\nSemaphoreHandle_t busMutex;\nTimerHandle_t reportTimer;\n\nvoid sensorTask(void *arg) {\n  int reading = analogRead(34);\n  xQueueSend(sensorQueue, &reading, portMAX_DELAY);\n  vTaskDelay(pdMS_TO_TICKS(100));\n}\n\nvoid displayTask(void *arg) {\n  int value = 0;\n  if (xQueueReceive(sensorQueue, &value, portMAX_DELAY)) {\n    if (xSemaphoreTake(busMutex, portMAX_DELAY)) {\n      Serial.println(value);\n      xSemaphoreGive(busMutex);\n    }\n  }\n}\n\nvoid reportCallback(TimerHandle_t timer) {\n  Serial.println("status");\n}\n\nvoid setup() {\n  sensorQueue = xQueueCreate(8, sizeof(int));\n  busMutex = xSemaphoreCreateMutex();\n  reportTimer = xTimerCreate("report", pdMS_TO_TICKS(5000), pdTRUE, nullptr, reportCallback);\n  xTaskCreate(sensorTask, "Sensor reader", 2048, nullptr, 2, nullptr);\n  xTaskCreate(displayTask, "Display update", 2048, nullptr, 1, nullptr);\n  xTimerStart(reportTimer, 0);\n}\n\nvoid loop() {\n  vTaskDelay(portMAX_DELAY);\n}\n`

function inferName(kind: ResourceKind, call: string, args: string): string {
  const first = args.split(',')[0]?.trim() ?? ''
  const assigned = call.match(/\b(\w+)\s*=\s*$/)?.[1]
  if (kind === 'task') return first.replace(/\*.*$/, '').trim() || 'Task'
  if (kind === 'timer') return assigned || first.replace(/^"|"$/g, '') || 'Timer'
  return assigned || first.replace(/^"|"$/g, '') || kindMeta[kind].label
}

function getArgumentRanges(source: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = []
  let start = 0
  let depth = 0
  let quote = ''
  let escaped = false
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index]
    if (quote) {
      if (escaped) escaped = false
      else if (character === '\\') escaped = true
      else if (character === quote) quote = ''
      continue
    }
    if (character === '"' || character === "'") quote = character
    else if (character === '(' || character === '[' || character === '{') depth += 1
    else if (character === ')' || character === ']' || character === '}') depth = Math.max(0, depth - 1)
    else if (character === ',' && depth === 0) {
      ranges.push([start, index])
      start = index + 1
    }
  }
  if (source.trim()) ranges.push([start, source.length])
  return ranges
}

function integerLiteral(argument: string | undefined): number | undefined {
  const match = argument?.trim().match(/^\(?\s*(\d+)\s*\)?[uUlL]*$/)
  return match ? Number(match[1]) : undefined
}

export function parseCode(code: string): Resource[] {
  const resources: Resource[] = []
  const patterns: [ResourceKind, RegExp][] = [
    ['task', /\bxTaskCreate(?:PinnedToCore)?\s*\(([^;]*?)\)\s*;/gs],
    ['queue', /\bxQueueCreate\s*\(([^;]*?)\)\s*;/gs],
    ['semaphore', /\bxSemaphoreCreate(Binary|Counting)\s*\(([^;]*?)\)|\bxSemaphoreCreateMutex\s*\(\s*\)/gs],
    ['mutex', /\bxSemaphoreCreateMutex\s*\(\s*\)/gs],
    ['timer', /\bxTimerCreate\s*\(([^;]*?)\)\s*;/gs],
  ]
  const seen = new Set<string>()
  for (const [kind, re] of patterns) {
    for (const match of code.matchAll(re)) {
      if (kind === 'semaphore' && match[0].includes('xSemaphoreCreateMutex')) continue
      const callStart = match.index ?? 0
      const prefix = code.slice(Math.max(0, callStart - 100), callStart)
      const args = match[2] ?? match[1] ?? ''
      const name = inferName(kind, prefix, args)
      const taskArgs = kind === 'task' ? getArgumentRanges(args).map(([start, end]) => args.slice(start, end)) : []
      const priority = kind === 'task' ? integerLiteral(taskArgs[4]) : undefined
      const pinnedCore = kind === 'task' && match[0].includes('PinnedToCore') ? integerLiteral(taskArgs[6]) : null
      const id = `${kind}:${name.replace(/\W/g, '_')}`
      if (seen.has(id)) continue
      seen.add(id)
      const detail = kind === 'task' ? `Приоритет ${priority ?? 'не задан'}`
        : kind === 'queue' ? `${args.split(',')[0]?.trim() || '—'} элементов`
        : kind === 'timer' ? args.split(',')[1]?.trim() || '—'
        : kind === 'mutex' ? 'Взаимное исключение'
        : 'Бинарный семафор'
      resources.push({ id, kind, name: name.replace(/^&/, '').trim(), detail, x: 0, y: 0, code: match[0], ...(priority !== undefined ? { priority } : {}), ...(kind === 'task' ? { core: pinnedCore ?? null } : {}) })
    }
  }
  // Find task-level communication by checking API calls inside each task function.
  const taskFunctions = [...code.matchAll(/void\s+(\w+)\s*\([^)]*\)\s*\{([\s\S]*?)\n\}/g)]
  for (const resource of resources) {
    if (resource.kind !== 'task') continue
    const fn = taskFunctions.find(m => (m[1] ?? '').trim() === resource.name)
    if (!fn) continue
    const body = fn[2] ?? ''
    for (const target of resources) {
      if (target.kind === 'task') continue
      const identifiers = target.name.split(/\s+/).filter(Boolean)
      if (identifiers.some(id => new RegExp(`\\b${id.replace(/[.*+?^${}()|[\\]\\]/g, '\\$&')}\\b`).test(body))) {
        // The graph uses directed task-to-resource edges; call names identify intent.
        const isSend = /xQueueSend|xSemaphoreGive|xTimerStart/.test(body)
        const isReceive = /xQueueReceive|xSemaphoreTake/.test(body)
        target.detail = target.detail
        ;(target as Resource & { _usedBy?: string[] })._usedBy ??= []
        ;(target as Resource & { _usedBy?: string[] })._usedBy!.push(`${resource.id}:${isSend ? 'send' : isReceive ? 'receive' : 'use'}`)
      }
    }
  }
  return resources.map((r, i) => ({ ...r, x: r.kind === 'task' ? 100 : 520, y: 95 + (i % Math.max(1, resources.length)) * 138 }))
}

export function parseLinks(resources: Resource[], code: string): Link[] {
  const tasks = resources.filter(r => r.kind === 'task')
  const links: Link[] = []
  for (const task of tasks) {
    const body = code.match(new RegExp(`void\\s+${task.name}\\s*\\([^)]*\\)\\s*\\{([\\s\\S]*?)\\n\\}`))?.[1] ?? ''
    for (const target of resources.filter(r => r.kind !== 'task')) {
      const escapedName = target.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const annotation = body.match(new RegExp(`@rtos-link\\s+${target.kind}\\s*:\\s*${escapedName}\\s*\\|\\s*([^\\r\\n]+)`))
      const callsResource = (apiPattern: string) => new RegExp(`\\b(?:${apiPattern})\\s*\\(\\s*&?${escapedName}\\b`).test(body)
      let sends = false
      let receives = false
      let takes = false
      let gives = false
      let usesTimer = false

      if (target.kind === 'queue') {
        sends = callsResource('xQueueSend(?:ToBack|ToFront|FromISR)?|xQueueOverwrite(?:FromISR)?')
        receives = callsResource('xQueueReceive(?:FromISR)?')
      } else if (target.kind === 'mutex' || target.kind === 'semaphore') {
        takes = callsResource('xSemaphoreTake(?:Recursive|FromISR)?')
        gives = callsResource('xSemaphoreGive(?:Recursive|FromISR)?')
      } else if (target.kind === 'timer') {
        usesTimer = callsResource('xTimer(?:Start|Stop|Reset|ChangePeriod|Delete)')
      }

      if (!annotation && !sends && !receives && !takes && !gives && !usesTimer) continue

      let source = task.id
      let destination = target.id
      let label = annotation?.[1]?.trim() ?? 'использует'
      if (!annotation && target.kind === 'queue') {
        label = sends && receives ? 'отправляет / получает' : sends ? 'отправляет в очередь' : 'получает из очереди'
        if (receives && !sends) {
          source = target.id
          destination = task.id
        }
      } else if (!annotation && target.kind === 'mutex') {
        label = takes && gives ? 'захватывает / освобождает' : takes ? 'захватывает' : 'освобождает'
      } else if (!annotation && target.kind === 'semaphore') {
        label = takes && gives ? 'ожидает / сигнализирует' : takes ? 'ожидает сигнал' : 'посылает сигнал'
        if (takes && !gives) {
          source = target.id
          destination = task.id
        }
      } else if (!annotation && target.kind === 'timer') {
        label = 'управляет таймером'
      }
      links.push({ id: `${task.id}-${target.id}`, source, target: destination, label })
    }
  }
  return links
}

export function initialCode() { return starter }

export function addResourceToCode(code: string, resource: Resource): string {
  const declaration = resource.kind === 'task'
    ? `  xTaskCreate(${resource.name}, "${resource.name}", 2048, nullptr, 1, nullptr);`
    : resource.kind === 'queue' ? `  ${resource.name} = xQueueCreate(8, sizeof(int));`
      : resource.kind === 'mutex' ? `  ${resource.name} = xSemaphoreCreateMutex();`
        : resource.kind === 'semaphore' ? `  ${resource.name} = xSemaphoreCreateBinary();`
          : `  ${resource.name} = xTimerCreate("${resource.name}", pdMS_TO_TICKS(1000), pdFALSE, nullptr, ${resource.name}Callback);`
  const handle = resource.kind === 'task' ? '' : resource.kind === 'queue' ? 'QueueHandle_t' : resource.kind === 'timer' ? 'TimerHandle_t' : 'SemaphoreHandle_t'
  const global = handle ? `${handle} ${resource.name};\n` : ''
  const pos = code.indexOf('void setup()')
  const insertAt = pos < 0 ? code.length : pos
  const withGlobal = global ? code.replace(/(void setup\s*\()/, `${global}\n$1`) : code
  const adjustedPos = withGlobal.indexOf('void setup()')
  if (adjustedPos < 0) return `${withGlobal}\n${declaration}\n`
  const setupBody = withGlobal.indexOf('{', adjustedPos)
  return `${withGlobal.slice(0, setupBody + 1)}\n${declaration}\n${withGlobal.slice(setupBody + 1)}`
}

export function addLinkToCode(code: string, from: Resource, to: Resource): string {
  const task = from.kind === 'task' ? from : to.kind === 'task' ? to : null
  const target = from.kind === 'task' ? to : from
  if (!task || target.kind === 'task') return code
  const annotation = `  // @rtos-link ${target.kind}: ${target.name} | uses\n`
  if (code.includes(annotation.trim())) return code
  const escaped = task.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const matcher = new RegExp(`(void\\s+${escaped}\\s*\\([^)]*\\)\\s*\\{)`)
  return code.replace(matcher, `$1\n${annotation.trimEnd()}`)
}

export function updateTaskPriority(code: string, task: Resource, priority: number): string {
  if (task.kind !== 'task' || !Number.isInteger(priority) || priority < 0 || !task.code) return code
  const sourceOffset = code.indexOf(task.code)
  if (sourceOffset < 0) return code
  const callOpen = task.code.indexOf('(')
  const callClose = task.code.lastIndexOf(')')
  if (callOpen < 0 || callClose <= callOpen) return code
  const argsStart = callOpen + 1
  const args = task.code.slice(argsStart, callClose)
  const priorityRange = getArgumentRanges(args)[4]
  if (!priorityRange) return code
  const rawArgument = args.slice(priorityRange[0], priorityRange[1])
  const leading = rawArgument.length - rawArgument.trimStart().length
  const valueStart = sourceOffset + argsStart + priorityRange[0] + leading
  const valueEnd = valueStart + rawArgument.trim().length
  return `${code.slice(0, valueStart)}${priority}${code.slice(valueEnd)}`
}

export function removeResourceFromCode(code: string, resource: Resource): string {
  if (resource.code) {
    const escaped = resource.code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    code = code.replace(new RegExp(`\\s*${escaped}`), '')
  }
  const kindType = resource.kind === 'queue' ? 'QueueHandle_t' : resource.kind === 'timer' ? 'TimerHandle_t' : resource.kind === 'task' ? '' : 'SemaphoreHandle_t'
  if (kindType) code = code.replace(new RegExp(`\\s*${kindType}\\s+${resource.name}\\s*;`), '')
  return code
}
