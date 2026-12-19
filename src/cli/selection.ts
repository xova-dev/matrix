import type { ExecutionPlan, MatrixConfig, NormalizedProduct } from '../types.js'
import type { Args } from './args.js'
import type { SelectionScreen } from './screen.js'
import process from 'node:process'
import { isCancel, multiselect, note, outro, select } from '@clack/prompts'
import { defaultEnvironmentForTarget, listMatrixEnvironments, loadMatrixConfig } from '../config/index.js'
import { createExecutionPlan } from '../execution/plan.js'
import { validateBatchExecution } from '../execution/preflight.js'
import { CLI_COMMANDS } from './args.js'
import { createSelectionScreen, isInteractiveTerminal } from './screen.js'

const defaultTargetLabels = {
  dev: '开发',
  build: '构建',
  dist: '打包',
  preview: '预览',
  test: '测试',
}
const preferredTargets = Object.keys(defaultTargetLabels)
const builtinCommands: readonly string[] = Object.values(CLI_COMMANDS)
type LoadedConfig = Awaited<ReturnType<typeof loadMatrixConfig>>

export interface Selection {
  loaded: LoadedConfig
  products: string[]
  target: string
  variants: string[]
  env: string
  plan: ExecutionPlan
}

function supportedVariants(product: NormalizedProduct, target: string): string[] {
  return Object.keys(product.variants).filter(name => product.variants[name]!.targets[target])
}

function commonVariants(products: NormalizedProduct[], target: string): string[] {
  const supported = supportedVariants(products[0]!, target)
  return products.length === 1
    ? supported
    : supported.filter(name => products.every(product => product.variants[name]?.targets[target]))
}

function targetNames(product: NormalizedProduct, variants: string[]): string[] {
  const names = variants.length
    ? variants
    : Object.keys(product.variants)
  for (const name of names) {
    if (!Object.hasOwn(product.variants, name))
      throw new Error(`Unknown variant for product ${product.key}: ${name}`)
  }
  const targets = [
    ...new Set(names.flatMap(name => Object.keys(product.variants[name]!.targets))),
  ]
  return targets.filter(target => !variants.length || names.every(name => product.variants[name]!.targets[target]))
    .sort((a, b) => (!preferredTargets.includes(a)
      ? 99
      : preferredTargets.indexOf(a)) - (!preferredTargets.includes(b)
      ? 99
      : preferredTargets.indexOf(b)) || a.localeCompare(b))
}

function lookupLabel(labels: Record<string, string> | undefined, target: string): string | undefined {
  return labels && Object.hasOwn(labels, target)
    ? labels[target]
    : undefined
}

interface ActionOption {
  value: string
  label: string
  hint: string
}

function targetOptions(config: MatrixConfig, product: NormalizedProduct, variants: string[]): ActionOption[] {
  return targetNames(product, variants).map((value) => {
    const supported = supportedVariants(product, value)
    const scope = supported.length === Object.keys(product.variants).length
      ? 'all variants'
      : `only ${supported.join(', ')}`
    const fallback = lookupLabel(config.targetLabels, value) ?? lookupLabel(defaultTargetLabels, value)
    const projectLabels = new Set(supported.map(name => lookupLabel(config.projects[product.variants[name]!.project]!.targetLabels, value) ?? fallback))
    const [sharedLabel] = projectLabels
    const label = lookupLabel(product.targetLabels, value) ?? (projectLabels.size === 1
      ? sharedLabel
      : fallback)
    return {
      value,
      label: value,
      hint: label
        ? `${label} · ${scope}`
        : scope,
    }
  })
}

/** For an action chosen in the wizard, narrow scope only when the menu advertises it. */
function actionOptions(config: MatrixConfig, products: NormalizedProduct[], variants: string[], preview: boolean): ActionOption[] {
  const options = targetOptions(config, products[0]!, variants)
  if (products.length === 1)
    return options
  const actions = products.slice(1).map(product => targetNames(product, variants))
  return options.flatMap(({ value, label }) => {
    if ((!preview && value !== 'dist') || !actions.every(names => names.includes(value)))
      return []
    const all = products.every(product => supportedVariants(product, value).length === Object.keys(product.variants).length)
    const common = all
      ? []
      : commonVariants(products, value)
    if (!all && !common.length)
      return []
    return [
      {
        value,
        label,
        hint: all
          ? 'all variants per product'
          : `only ${common.join(', ')}`,
      },
    ]
  })
}

function validateSelection(product: NormalizedProduct, target: string, variants: string[]): void {
  for (const name of variants.length
    ? variants
    : Object.keys(product.variants)) {
    if (!Object.hasOwn(product.variants, name))
      throw new Error(`Unknown variant for product ${product.key}: ${name}`)
    if (!Object.hasOwn(product.variants[name]!.targets, target)) {
      const supported = supportedVariants(product, target)
      throw new Error(`Target ${target} is not available for ${product.key}/${name
      }${supported.length
        ? `. Select supported variants explicitly: --variant ${supported.join(',')}`
        : `. Available targets: ${targetNames(product, []).join(', ')}`}`)
    }
  }
}

function quote(value: string): string {
  return /^[\w:.,/-]+$/.test(value)
    ? value
    : `'${value.replace(/'/g, '\'\\\'\'')}'`
}

export function selectionCommand(selection: Selection, plan = false): string {
  const { products, target } = selection
  const named = builtinCommands.includes(target) && !plan
  const keys = products.length === 1 && !named && !products[0]!.startsWith('-')
    ? products
    : products.flatMap(key => key.startsWith('-')
        ? [`--product=${key}`]
        : ['-p', key])
  return [
    'matrix',
    ...(plan
      ? [CLI_COMMANDS.plan]
      : named
        ? []
        : [target]),
    ...keys,
    ...(plan || named
      ? ['-t', target]
      : []),
    ...(selection.variants.length
      ? [
          '-v',
          selection.variants.join(','),
        ]
      : []),
    '-e',
    selection.env,
  ].map(quote).join(' ')
}

export function selectionSummary(selection: Selection): string {
  const scopes = new Map<string, string[]>()
  const dependencies: string[] = []
  const modes = new Set<string>()
  for (const task of selection.plan.tasks) {
    if (task.target !== selection.target || (selection.variants.length && !selection.variants.includes(task.variant))) {
      dependencies.push(task.id)
      continue
    }
    modes.add(String(task.env.NODE_ENV))
    const variants = scopes.get(task.product) ?? []
    variants.push(task.variant)
    scopes.set(task.product, variants)
  }
  return [
    ...selection.products.map((key, index) => {
      const prefix = selection.products.length > 1
        ? `${index + 1}. `
        : ''
      return `${prefix}${key} · ${selection.target} · ${scopes.get(key)?.join(', ') ?? ''} · ${selection.env}`
    }),
    `Node mode: ${[...modes].join(', ')}`,
    ...(selection.plan.preparations ?? []).map(step => `Prepare: ${step.project} before ${step.beforeTask}`),
    ...(dependencies.length
      ? [`Dependencies: ${dependencies.join(', ')}`]
      : []),
    ...selection.plan.tasks.flatMap(task => task.dependsOn.map(dependency => `${task.id} waits for ${dependency.id} (${dependency.condition})`)),
  ].join('\n')
}

/** Complete only missing selections; a fully specified command never opens prompts. */
export async function resolveSelection(args: Args): Promise<Selection | null> {
  const screen = createSelectionScreen()
  let selection: Selection | null = null
  try {
    selection = await completeSelection(args, screen)
    if (selection && selection.products.length > 1 && args.command !== CLI_COMMANDS.plan && !screen.signal.aborted)
      await validateBatchExecution(selection.plan)
    if (screen.signal.aborted)
      selection = null
  }
  catch (error) {
    if (!screen.signal.aborted)
      throw error
    selection = null
  }
  finally {
    screen.close()
  }
  if (!selection) {
    if (!screen.signal.aborted)
      process.exitCode = 130
    outro('Cancelled')
  }
  return selection
}

async function completeSelection(args: Args, screen: SelectionScreen): Promise<Selection | null> {
  const interactive = isInteractiveTerminal()
  let target = args.target ?? (args.command && args.command !== CLI_COMMANDS.plan
    ? args.command
    : undefined)
  let env = args.env ?? defaultEnvironmentForTarget(target ?? 'dev')
  let loaded: LoadedConfig = await loadMatrixConfig({ envName: env, signal: screen.signal })
  const preview = args.command === CLI_COMMANDS.plan
  let keys = args.products
  let showConfiguration = interactive && !args.command && !args.target

  if (!keys) {
    const available = Object.values(loaded.products)
    if (!available.length)
      throw new Error('No products configured')
    if (available.length === 1) {
      keys = [available[0]!.key]
    }
    else {
      if (!interactive)
        throw new Error(`Product is required in non-interactive mode. Try: matrix <target> <product>. Products: ${Object.keys(loaded.products).join(', ')}`)
      screen.page()
      const options = available.map(product => ({ value: product.key, label: product.name, hint: `${product.key} · ${Object.keys(product.variants).join(', ')}` }))
      const multiple = preview || target === 'dist' || (!target && available.some(product => supportedVariants(product, 'dist').length))
      const selected = multiple
        ? await multiselect({
            signal: screen.signal,
            message: 'Select products in order (multiple for plan or dist)',
            options,
            required: true,
          })
        : await select({ signal: screen.signal, message: 'Select product', options })
      if (isCancel(selected))
        return null
      keys = Array.isArray(selected)
        ? selected
        : [selected]
      showConfiguration = true
    }
  }
  const batch = keys.length > 1
  const productArgs = keys.map(key => `-p ${quote(key)}`).join(' ')
  const selectedProducts = (): NormalizedProduct[] => keys.map((key) => {
    if (!Object.hasOwn(loaded.products, key))
      throw new Error(`Unknown product: ${key} in environment ${loaded.envName}`)
    return loaded.products[key]!
  })
  let variants = args.variants
  while (true) {
    let products = selectedProducts()
    if (!target) {
      if (batch && !interactive && !preview)
        throw new Error(`Target is required in non-interactive mode. Try: matrix dist ${productArgs}`)
      const options = actionOptions(loaded.config, products, args.variants, preview)
      if (!options.length) {
        throw new Error(`No common ${batch && !preview
          ? 'dist '
          : ''}target available for ${productArgs}`)
      }
      if (options.length === 1) {
        target = options[0]!.value
      }
      else {
        if (!interactive)
          throw new Error(`Target is required in non-interactive mode. Try: matrix ${preview ? 'plan ' : ''}${productArgs} -t ${options[0]!.value}. Targets: ${options.map(option => option.value).join(', ')}`)
        screen.page()
        const selected = await select<string>({
          signal: screen.signal,
          message: 'Select action',
          options,
          initialValue: options[0]!.value,
        })
        if (isCancel(selected))
          return null
        target = selected
        showConfiguration = true
      }
      // An inferred target must keep the requested scope unless the wizard will confirm it.
      const action = target
      if (showConfiguration && !args.variants.length && products.some(product => Object.values(product.variants).some(variant => !variant.targets[action])))
        variants = commonVariants(products, action)
      env = args.env ?? defaultEnvironmentForTarget(target)
    }
    if (batch && !preview && target !== 'dist')
      throw new Error(`Multiple products require plan or dist. Try: matrix plan ${productArgs} -t ${quote(target)}`)
    if (loaded.envName !== env) {
      loaded = await loadMatrixConfig({ envName: env, signal: screen.signal })
      products = selectedProducts()
    }
    for (const product of products) validateSelection(product, target, variants)
    const plan = createExecutionPlan({
      ...loaded,
      productNames: keys,
      target,
      variantNames: variants,
    })
    const selection: Selection = {
      loaded,
      products: keys,
      target,
      variants,
      env,
      plan,
    }
    if (!showConfiguration)
      return selection

    screen.page()
    const applicable = commonVariants(products, target)
    const canEditVariants = applicable.length > 1
      || (applicable.length === 1 && !variants.length && products.some(item => Object.keys(item.variants).length > 1))
    const product = products[0]!
    const scope = variants.length
      ? variants.join(', ')
      : batch
        ? 'all per product'
        : Object.keys(product.variants).join(', ')
    if (batch)
      note(`${selectionSummary(selection)}\n\n${selectionCommand(selection, preview)}`, 'Product order')
    const next = await select({
      signal: screen.signal,
      message: `${batch
        ? `${keys.length} products`
        : product.name} · ${target}`,
      options: [
        {
          value: 'run',
          label: args.command === CLI_COMMANDS.plan
            ? 'Print plan'
            : 'Run',
        },
        { value: 'variants', label: `Variants: ${scope}`, disabled: !canEditVariants },
        { value: 'env', label: `Environment: ${env}` },
        { value: 'details', label: 'Execution details' },
        { value: 'back', label: 'Back to actions' },
      ],
    })
    if (isCancel(next))
      return null
    if (next === 'run')
      return selection
    if (next === 'back') {
      target = undefined
      variants = args.variants
      env = args.env ?? defaultEnvironmentForTarget('dev')
      if (loaded.envName !== env)
        loaded = await loadMatrixConfig({ envName: env, signal: screen.signal })
    }
    else if (next === 'variants') {
      screen.page()
      const selected = await multiselect({
        signal: screen.signal,
        message: 'Select variants (at least one)',
        required: true,
        initialValues: variants.length ? variants : applicable,
        options: applicable.map(value => ({ value, label: product.variants[value]!.name ?? value })),
      })
      if (isCancel(selected))
        return null
      variants = selected
    }
    else if (next === 'details') {
      screen.page()
      note(`${selectionSummary(selection)}\n\n${selectionCommand(selection, args.command === CLI_COMMANDS.plan)}`, 'Execution details')
      const selected = await select({
        signal: screen.signal,
        message: 'Execution details',
        options: [
          { value: 'back', label: 'Back to configuration' },
        ],
      })
      if (isCancel(selected))
        return null
    }
    else {
      const environments = await listMatrixEnvironments({
        ...(!batch
          ? { productName: product.key }
          : {}),
        envName: env,
        signal: screen.signal,
      })
      screen.page()
      const selected = await select({
        signal: screen.signal,
        message: 'Select environment',
        initialValue: env,
        options: [
          ...new Set([...environments, env]),
        ].map(value => ({ value, label: value })),
      })
      if (isCancel(selected))
        return null
      env = selected
    }
  }
}
