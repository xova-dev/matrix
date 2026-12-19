import type { ExecutionPlan } from '../types.js'
import consola from 'consola'

export interface FailureContext {
  id: string
  phase: 'preparation' | 'command' | 'readiness' | 'artifact handling' | 'cleanup'
  project?: string
  affectedTask?: string
  step?: number
  steps?: number
}

type Outcome = 'not run' | 'running' | 'completed' | 'failed' | 'cancelled' | 'stopped'

interface ReportEntry {
  continuous: boolean
  outcome: Outcome
}

class ReportGroup {
  readonly entries = new Map<string, ReportEntry>()
  readonly artifacts = new Map<string, 'delivered' | 'pruned'>()
  lastTask?: string
  outcome: Outcome = 'not run'
}

/** Internal execution diagnostics; never added to the serialized plan. */
export class ExecutionFailure extends Error {
  constructor(message: string, readonly context: FailureContext, cause: unknown) {
    super(message, { cause })
  }
}

/** One invocation, including cleanup and explicit prepare's type generation. */
export class ExecutionReport {
  private readonly startedAt = performance.now()
  private readonly products = new Map<string, ReportGroup>()
  private current: ReportGroup
  private readonly failures: string[] = []
  private printed = false
  private signal: false | 'SIGINT' | 'SIGTERM' = false

  constructor(plan: ExecutionPlan) {
    const owners = plan.preparations && new Map<string, ReportGroup>()
    for (const task of plan.tasks) {
      let group = this.products.get(task.product)
      if (!group) {
        group = new ReportGroup()
        this.products.set(task.product, group)
      }
      group.lastTask = task.id
      owners?.set(task.id, group)
    }
    this.current = this.products.values().next().value ?? new ReportGroup()
    for (const step of plan.preparations ?? []) {
      const group = step.beforeTask
        ? owners!.get(step.beforeTask)!
        : this.current
      group.entries.set(step.id, { continuous: false, outcome: 'not run' })
    }
    for (const task of plan.tasks)
      this.products.get(task.product)!.entries.set(task.id, { continuous: task.continuous, outcome: 'not run' })
  }

  private singleLine(message: string): string {
    // Keep arbitrary error text from adding terminal controls or fake summary rows.
    return message.replace(/\p{Cc}/gu, ' ')
  }

  // Shared preparation may visit another product's context on behalf of this task.
  beginTask(product: string): void {
    this.current = this.products.get(product)!
    this.current.outcome = 'running'
  }

  start(id: string): void {
    const entry = this.current.entries.get(id) ?? { continuous: false, outcome: 'not run' }
    entry.outcome = 'running'
    this.current.entries.set(id, entry)
  }

  complete(id: string): void {
    const entry = this.current.entries.get(id)
    if (entry && entry.outcome === 'running') {
      entry.outcome = entry.continuous ? 'stopped' : 'completed'
      if (id === this.current.lastTask)
        this.current.outcome = entry.outcome
    }
  }

  cancel(signal: 'SIGINT' | 'SIGTERM'): void {
    this.signal = signal
  }

  readonly artifact = (path: string, status: 'delivered' | 'pruned' = 'delivered'): void => {
    if (status === 'delivered' || this.current.artifacts.has(path))
      this.current.artifacts.set(path, status)
  }

  fail(context: FailureContext, error: unknown): ExecutionFailure {
    if (error instanceof ExecutionFailure)
      return error
    if (this.current.outcome === 'running' && context.phase !== 'cleanup')
      this.current.outcome = 'failed'
    const entry = this.current.entries.get(context.id)
    if (entry)
      entry.outcome = 'failed'
    const details = [
      context.phase,
      ...(context.project
        ? [`project ${context.project}`]
        : []),
      ...(context.affectedTask
        ? [`affected task ${context.affectedTask}`]
        : []),
      ...(context.step !== undefined
        ? [`step ${context.step}/${context.steps}`]
        : []),
    ]
    const code = error instanceof Error && 'code' in error
      ? String(error.code)
      : undefined
    // Process errors can contain the full command in message/shortMessage.
    const reason = error instanceof Error && 'command' in error
      ? `Unable to execute command${code
        ? ` (${code})`
        : ''}`
      : error instanceof Error
        ? `${error.message}${code
          ? ` (${code})`
          : ''}`
        : 'Unknown execution error'
    const message = this.singleLine(`${context.id} [${details.join(', ')}]: ${reason}`)
    this.failures.push(message)
    return new ExecutionFailure(message, context, error)
  }

  print(): void {
    if (this.printed)
      return
    this.printed = true
    const outcome = this.failures.length
      ? 'failed'
      : this.signal ? 'cancelled' : 'succeeded'
    const lines = [`Execution ${outcome}${this.signal
      ? ` (${this.signal})`
      : ''} — ${((performance.now() - this.startedAt) / 1000).toFixed(2)}s`]
    const status = (value: Outcome, continuous = false): Outcome => {
      if (value !== 'running')
        return value
      return this.signal && !continuous
        ? 'cancelled'
        : 'stopped'
    }
    const grouped = this.products.size > 1
    const indent = grouped ? '    ' : '  '
    const entries = (group: ReportGroup): void => {
      for (const [id, entry] of group.entries)
        lines.push(`${indent}${id}: ${status(entry.outcome, entry.continuous)}`)
    }
    const artifacts = (group: ReportGroup): void => {
      for (const [file, state] of group.artifacts) {
        lines.push(`${indent}${state === 'pruned'
          ? 'Pruned artifact'
          : 'Artifact'}: ${file}`)
      }
    }
    if (grouped) {
      for (const [product, group] of this.products) {
        lines.push(`  Product ${product}: ${status(group.outcome)}`)
        entries(group)
        artifacts(group)
      }
    }
    else {
      entries(this.current)
    }
    for (const failure of this.failures)
      lines.push(`  Failure: ${failure}`)
    if (!grouped)
      artifacts(this.current)
    consola.info(lines.map(line => this.singleLine(line)).join('\n'))
  }
}
