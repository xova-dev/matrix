#!/usr/bin/env node
import type { EnvMap } from '../types.js'
import process from 'node:process'
import consola from 'consola'
import { loadMatrixConfig } from '../config/index.js'
import { diagnoseWorkspace } from '../execution/doctor.js'
import { runExecutionPlan } from '../execution/exec.js'
import { createPreparationPlan } from '../execution/plan.js'
import { createPreparation } from '../execution/preparation.js'
import { ExecutionReport } from '../execution/report.js'
import { CLI_COMMANDS, cliHelp, parseArgs, validateCliArgs } from './args.js'
import { resolveSelection, selectionCommand, selectionSummary } from './selection.js'

export async function runCli(argv: string[] = process.argv.slice(2)): Promise<void> {
  const args = parseArgs(argv)
  validateCliArgs(args)
  if (args.command === CLI_COMMANDS.help || args.help) {
    console.log(await cliHelp())
    return
  }
  if (args.command === CLI_COMMANDS.doctor) {
    const loaded = await loadMatrixConfig({
      ...(args.env
        ? { envName: args.env }
        : {}),
    })
    const diagnostics = await diagnoseWorkspace({
      config: loaded.config,
      projects: loaded.projects,
      products: loaded.products,
      externalEnv: loaded.externalEnv,
      cwd: loaded.cwd,
      envName: loaded.envName,
    })
    for (const diagnostic of diagnostics) {
      const message = [
        diagnostic.subject,
        `(${diagnostic.path}):`,
        diagnostic.message,
        'Fix:',
        diagnostic.suggestion,
        ...(diagnostic.blockedTasks?.length
          ? [`Blocked: ${diagnostic.blockedTasks.join(', ')}`]
          : []),
      ].join(' ')
      if (diagnostic.severity === 'error')
        consola.error(message)
      else
        consola.warn(message)
    }
    const errors = diagnostics.filter(diagnostic => diagnostic.severity === 'error').length
    if (errors)
      throw new Error(`Doctor found ${errors} error(s).`)
    consola.success(`Configuration is valid: ${loaded.configFile ?? 'matrix.config.ts'}`)
    return
  }
  if (args.command === CLI_COMMANDS.prepare) {
    const loaded = await loadMatrixConfig({
      ...(args.env
        ? { envName: args.env }
        : {}),
    })
    const selectedProduct = args.product ? loaded.products[args.product] : undefined
    if (args.product && !selectedProduct)
      throw new Error(`Unknown product: ${args.product}`)
    const products = selectedProduct
      ? [selectedProduct]
      : Object.values(loaded.products)
    const plan = createPreparationPlan({
      ...loaded,
      productNames: products.map(product => product.key),
    })
    const report = new ExecutionReport(plan)
    let result
    try {
      result = await runExecutionPlan(plan, {
        report,
        preparation: createPreparation(loaded, plan, products.map(product => product.key), output => report.artifact(output)),
      })
    }
    finally {
      report.print()
    }
    if (result.cancelled) {
      process.exitCode = result.cancelled === 'SIGINT'
        ? 130
        : 143
    }
    return
  }
  const selection = await resolveSelection(args)
  if (!selection)
    return
  if (args.command === CLI_COMMANDS.plan) {
    const { plan } = selection
    const { envSchema: _envSchema, contexts: _contexts, ...visiblePlan } = plan
    const declaredEnvKeys = new Set(selection.declaredEnvKeys)
    const visibleEnv = (env: EnvMap): EnvMap => Object.fromEntries(Object.entries(env).filter(([key]) => declaredEnvKeys.has(key) || key.startsWith('MATRIX_') || key === 'NODE_ENV'))
    console.log(JSON.stringify({
      ...visiblePlan,
      ...(plan.preparations
        ? {
            preparations: plan.preparations.map(step => ({
              ...step,
              env: visibleEnv(step.env),
            })),
          }
        : {}),
      tasks: plan.tasks.map(({ env, ...task }) => ({
        ...task,
        env: visibleEnv(env),
      })),
    }, null, 2))
    return
  }
  consola.info(`${selectionSummary(selection)}\n${selectionCommand(selection)}`)
  const result = await runExecutionPlan(selection.plan, {
    preparation: createPreparation(selection.loaded, selection.plan),
  })
  if (result.cancelled) {
    process.exitCode = result.cancelled === 'SIGINT'
      ? 130
      : 143
  }
}
