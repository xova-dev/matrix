import type { ExecutionPlan, ExecutionTask } from '../types.js'
import { lstat, readlink } from 'node:fs/promises'
import path from 'pathe'
import { assertSafeOutputDirectory } from '../utils/output.js'
import { containsPath, resolveFilesystemPath, resolveFuturePath } from '../utils/path.js'

function overlaps(left: string, right: string): boolean {
  return containsPath(left, right) || containsPath(right, left)
}

// A clean or move removes the directory entry and every link below it. Follow
// aliases only up to that boundary; the rest will be created by this run.
async function stagingPath(filename: string, removed: Set<string>): Promise<string> {
  const physical = await resolveFuturePath(filename)
  if (!removed.size || physical === filename)
    return physical

  let parent = path.parse(filename).root
  const parts = filename.slice(parent.length).split('/')
  for (const [index, part] of parts.entries()) {
    const entry = path.join(parent, part)
    if (removed.has(entry))
      return path.join(entry, ...parts.slice(index + 1))
    const resolved = await resolveFuturePath(entry)
    if (resolved !== entry && (await lstat(entry)).isSymbolicLink()) {
      const target = resolveFilesystemPath(parent, await readlink(entry), ...parts.slice(index + 1))
      return stagingPath(target, removed)
    }
    parent = resolved
  }
  return physical
}

/** Check the selected graph before any product can clean, prepare or publish. */
export async function validateBatchExecution(plan: ExecutionPlan): Promise<void> {
  const continuous = plan.tasks.find(task => task.continuous)
  if (continuous)
    throw new Error(`Multi-product dist cannot run continuous task ${continuous.id}`)
  if (!plan.tasks.some(task => task.artifacts))
    return

  const root = await resolveFuturePath(plan.artifactsRoot)
  const projects = new Map<string, string>()
  const deliveries = new Map<string, { directory: string, physical: string }>()
  for (const task of plan.tasks) {
    if (!projects.has(task.projectRoot))
      projects.set(task.projectRoot, await resolveFuturePath(task.projectRoot))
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
  const removed = new Set<string>()
  for (const task of plan.tasks) {
    const { artifacts } = task
    const physical = await stagingPath(task.outputDir, removed)
    const removesSource = artifacts && (artifacts.clean || artifacts.mode !== 'archive')
    // rm and rename act on the final directory entry, not its link target.
    const source = removesSource
      ? path.join(await stagingPath(path.dirname(task.outputDir), removed), path.basename(task.outputDir))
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
      removed.add(source)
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
