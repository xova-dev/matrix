import type { ExecutionPlan, ExecutionTask } from '../types.js'
import { lstat, readlink, stat } from 'node:fs/promises'
import nativePath from 'node:path'
import path from 'pathe'
import { assertSafeOutputDirectory } from '../utils/output.js'
import { containsPath, resolveExistingPath, resolveFuturePath } from '../utils/path.js'

function overlaps(left: string, right: string): boolean {
  return containsPath(left, right) || containsPath(right, left)
}

interface StagingChange {
  directory: string
  moved: boolean
}

function latestChange(changes: StagingChange[], entry: string): StagingChange | undefined {
  for (let i = changes.length - 1; i >= 0; i--) {
    const change = changes[i]!
    if (containsPath(change.directory, entry))
      return change
  }
}

async function stagingPath(filename: string, changes: StagingChange[], existing?: string): Promise<string> {
  const physical = existing ?? await resolveFuturePath(filename)
  if (!changes.length || physical === filename)
    return physical

  // A link target must exist when traversed, unlike an output the command can
  // create. Resolve each hop before consuming '..' in the raw readlink text.
  async function walk(parent: string, value: string, link?: string): Promise<string> {
    const root = nativePath.parse(value).root
    if (root)
      parent = path.normalize(root)
    const parts = value.slice(root.length).split(nativePath.sep === '/'
      ? '/'
      : /[/\\]/)
    for (const [index, part] of parts.entries()) {
      if (!part || part === '.')
        continue
      if (part === '..') {
        parent = path.dirname(parent)
        continue
      }
      const entry = path.join(parent, part)
      const change = latestChange(changes, entry)
      if (change) {
        const { directory, moved } = change
        // A previous clean or move discarded all links below this boundary.
        if (!link)
          return path.join(entry, ...parts.slice(index + 1))
        if (moved)
          throw new Error(`Cannot use ${filename}: dangling symlink ${link} after moving ${directory}`)
        if (!containsPath(entry, directory))
          throw new Error(`Cannot verify symlink ${link} to ${entry} after cleaning ${directory}`)
        parent = directory
        continue
      }
      const resolved = await resolveFuturePath(entry)
      parent = resolved !== entry && (await lstat(entry)).isSymbolicLink()
        ? await walk(parent, await readlink(entry), entry)
        : resolved
    }
    return parent
  }

  return walk('', filename)
}

/** Check the selected graph before any product can clean, prepare or publish. */
export async function validateBatchExecution(plan: ExecutionPlan): Promise<void> {
  const continuous = plan.tasks.find(task => task.continuous)
  if (continuous)
    throw new Error(`Multi-product dist cannot run continuous task ${continuous.id}`)
  const projects = new Map<string, string>()
  const delivering = plan.tasks.some(task => task.artifacts)
  for (const task of plan.tasks) {
    if (projects.has(task.cwd))
      continue
    const info = await stat(task.cwd).catch((cause: unknown) => {
      throw new Error(`${task.id}: project directory is missing or inaccessible: ${task.cwd}`, { cause })
    })
    if (!info.isDirectory())
      throw new Error(`${task.id}: project root is not a directory: ${task.cwd}`)
    projects.set(task.cwd, delivering
      ? await resolveExistingPath(task.cwd)
      : task.cwd)
  }
  if (!delivering)
    return

  const root = await resolveFuturePath(plan.artifactsRoot)
  const deliveries = new Map<string, { directory: string, physical: string }>()
  for (const task of plan.tasks) {
    if (!task.artifacts)
      continue
    for (const key of [task.product, plan.envName, task.variant]) {
      if (!key || key === '.' || key === '..' || /[/\\]/.test(key))
        throw new Error(`Unsafe artifact path component "${key}" for ${task.id}`)
    }
    if (deliveries.has(task.product))
      continue
    const directory = path.join(plan.artifactsRoot, task.product, plan.envName)
    const physical = await resolveFuturePath(directory)
    if (!containsPath(root, physical) || containsPath(physical, root))
      throw new Error(`Artifact destination for ${task.id} must stay inside ${plan.artifactsRoot}`)
    for (const [product, other] of deliveries) {
      if (overlaps(other.physical, physical))
        throw new Error(`Artifact destinations for ${product} and ${task.product} overlap: ${physical}`)
    }
    deliveries.set(task.product, { directory, physical })
  }

  // Archive and ordinary commands leave output in place. A clean or a move
  // removes that ownership, so later products can safely reuse the directory.
  const retained = new Map<ExecutionTask, string>()
  const changes: StagingChange[] = []
  for (const task of plan.tasks) {
    const { artifacts } = task
    const physical = await stagingPath(task.outputDir, changes)
    const removesSource = artifacts && (artifacts.clean || artifacts.mode !== 'archive')
    // rm and rename act on the final directory entry, not its link target.
    const source = removesSource
      ? path.join(await stagingPath(path.dirname(task.outputDir), changes), path.basename(task.outputDir))
      : physical
    for (const [product, delivery] of deliveries) {
      if (overlaps(task.outputDir, delivery.directory) || overlaps(physical, delivery.physical)
        || (source !== physical && overlaps(source, delivery.physical))) {
        throw new Error(`Output of ${task.id} overlaps the artifact destination for ${product}: ${delivery.directory}`)
      }
    }
    if (removesSource) {
      try {
        for (const [project, resolved] of projects) {
          assertSafeOutputDirectory(project, task.outputDir)
          assertSafeOutputDirectory(resolved, physical)
        }
      }
      catch (error) {
        throw new Error(`${task.id}: ${error instanceof Error
          ? error.message
          : String(error)}`, { cause: error })
      }
      if (!artifacts.clean && (!containsPath(source, physical) || !containsPath(physical, source)))
        throw new Error(`${task.id} cannot move a symlink as an artifact; enable artifacts.clean or use a real output directory`)
      changes.push({ directory: source, moved: artifacts.mode !== 'archive' })
      // A link may pass through a removed directory even if its final target
      // lies outside it, e.g. a link to "staging/../artifacts".
      for (const delivery of deliveries.values()) {
        if (delivery.directory !== delivery.physical && await stagingPath(delivery.directory, changes, delivery.physical) !== delivery.physical)
          throw new Error(`Cannot verify artifact destination ${delivery.directory} after ${task.id}`)
      }
    }
    if (artifacts) {
      for (const [owner, output] of retained) {
        if (!artifacts.clean && owner.product !== task.product && overlaps(source, output))
          throw new Error(`${task.id} would reuse output from ${owner.id}; enable artifacts.clean or use separate output directories`)
        if (removesSource && containsPath(source, output))
          retained.delete(owner)
      }
    }
    if (!artifacts || artifacts.mode === 'archive')
      retained.set(task, source)
  }
}
