/** Values that can be passed to a process as environment variables. */
export type Scalar = string | number | boolean

/** Node.js runtime mode exported as `NODE_ENV` for child processes. */
export type NodeEnvironment = 'development' | 'production' | 'test'

/** A flat environment variable map. */
export type EnvMap = Record<string, Scalar>

// Keep string literals under `satisfies ProductConfig` until defineMatrixConfig
// can check enum members and string overrides against the assembled schemas.
type ConfigString = '' | (string & Record<never, never>)
type ConfigEnvMap = Record<string, ConfigString | number | boolean>

/** One root or product environment contract. Defaults use the declared native type. */
export type EnvField = { optional?: boolean } & (
  | { type: 'string', default?: string }
  | { type: 'number', default?: number }
  | { type: 'boolean', default?: boolean }
  | { type: 'enum', values: readonly [ConfigString, ...ConfigString[]], default?: ConfigString }
)

export type EnvSchema = Record<string, EnvField>

type EnvInput<Field extends EnvField> = Field extends { type: 'enum', values: readonly string[] }
  ? Field['values'][number]
  : Field extends { type: 'boolean' } ? boolean | 'true' | 'false'
    : Field extends { type: 'number' } ? number | `${number}` : string

type ConstrainedEnv<Schema extends EnvSchema> = EnvMap & { [Key in keyof Schema]?: EnvInput<Schema[Key]> }
interface ConstrainedEnvironment<Schema extends EnvSchema> { env?: ConstrainedEnv<Schema>, $env?: Record<string, { env?: ConstrainedEnv<Schema> }> }

type EmptySchema = Record<never, never>
// A dynamic field map has no statically known keys; runtime validation still applies.
type DeclaredSchema<Scope> = Scope extends { envSchema: infer Schema extends EnvSchema }
  ? string extends keyof Schema ? EmptySchema : Schema
  : EmptySchema

type ScopeConstraints<Local extends EnvSchema, Root extends EnvSchema = EmptySchema> = keyof (Local & Root) extends never
  ? unknown
  : ConstrainedEnvironment<Local & Root> & {
    envSchema?: {
      [Key in keyof Local]: Key extends keyof Root ? never
        : Local[Key] extends { type: 'enum', values: readonly string[] } ? Local[Key] & { default?: Local[Key]['values'][number] }
          : Local[Key]
    }
  }

/** Check each scope against its own declarations and any inherited root fields. */
export type MatrixConfigConstraints<Config extends MatrixConfig> = ScopeConstraints<DeclaredSchema<Config>> & {
  products: { [Key in keyof Config['products']]: ScopeConstraints<DeclaredSchema<Config['products'][Key]>, DeclaredSchema<Config>> }
}

/** Configuration for a project command such as `dev`, `build`, or `preview`. */
export interface CommandTarget {
  /** Command to execute from the project's root directory. */
  command: string | string[]
  /** Set false to skip this project's preparation for this target. */
  prepare?: boolean
  /** For dist only: collect shared host types, skip collection, or omit for schema-based detection. */
  typegen?: boolean
  /** Whether the command keeps running after it starts. Defaults from the target name. */
  continuous?: boolean
  /** Node.js runtime mode passed to the target process. */
  nodeEnv?: NodeEnvironment
  /** Readiness probe used by dependent continuous targets. */
  readyWhen?: {
    /** Probe type. Port probing is currently supported. */
    type: 'port'
    /** Host to probe. Defaults to the local host used by the probe. */
    host?: string
    /** TCP port that must accept a connection. */
    port: number
    /** Maximum time to wait for readiness, in milliseconds. */
    timeout?: number
  }
  /** Directory containing completed output, relative to the project root. Defaults to `dist`. */
  outputDir?: string
  /** How completed output should be materialized as an artifact. */
  artifacts?: ArtifactConfig
  /** Other variants that must run before this target. */
  dependsOn?: Array<string | TargetDependency>
}

/** Short target syntax containing only the command. */
export type TargetConfig = string | string[] | CommandTarget

/** Partial target configuration used to override a project's target on a variant. */
export type TargetOverride = string | string[] | Partial<CommandTarget>

export interface ArtifactConfig {
  mode?: 'move' | 'archive' | 'both'
  format?: 'zip' | 'tar.gz'
  /** Whether to clear the target output directory before execution. */
  clean?: boolean
}

/** Resolved artifact delivery settings for a target that enables artifacts. */
export interface NormalizedArtifactConfig {
  mode: 'move' | 'archive' | 'both'
  format: 'zip' | 'tar.gz'
  clean: boolean
}

/** Dependency on another variant of the same product. */
export interface TargetDependency {
  /** Variant that must be executed first. */
  variant: string
  /** Target to execute on the dependency. Defaults to the current target. */
  target?: string
  /** Dependency condition. Defaults to `ready` for continuous targets and `completed` otherwise. */
  condition?: 'completed' | 'ready'
}

interface TargetLabelConfig {
  /** Display labels for existing targets in the interactive action menu. */
  targetLabels?: Record<string, string>
}

/** A runnable project and the targets it exposes. */
export interface ProjectConfig extends TargetLabelConfig {
  /** Project directory, relative to the Matrix configuration directory. Defaults to `.`. */
  root?: string
  /** Host config used by prepare, relative to the project root. Does not change target commands. */
  configFile?: string
  /** Host for an unrecognized configFile name. Standard names, including explicit extensionless paths, infer their host. */
  configHost?: 'vite' | 'electron-vite' | 'nuxt'
  /** Set false for native host configuration: skip Matrix type preparation and host discovery. */
  typegen?: false
  /** Ordered finite commands establishing each product/variant/host context before host loading. Must be repeatable. */
  prepare?: CommandTarget['command']
  /** Named commands exposed by this project. */
  targets: Record<string, TargetConfig>
}

/** Configuration for a product variant, or a project name in short form. */
export type VariantConfig<ProjectKey extends string = string> = ProjectKey | {
  /** Project used to implement this variant. */
  project: ProjectKey
  /** Display name used in generated task metadata. */
  name?: string
  /** Slug used in generated task metadata. */
  slug?: string
  /** Application identifier used in generated task metadata. */
  appId?: string
  /** Release version overriding the product version; no identity suffix is applied. */
  version?: string
  /** Environment-specific identity suffixes for this variant. */
  suffixes?: Record<string, SuffixConfig>
  /** Target overrides or additional targets for this variant. */
  targets?: Record<string, TargetOverride>
}

/** Environment-specific suffixes for a product or variant identity. */
export interface SuffixConfig {
  /** Text appended to the display name. */
  name?: string
  /** Text appended to the slug. */
  slug?: string
  /** Text appended to the application identifier. */
  appId?: string
}

type ProjectKeys<Projects> = `${keyof Projects & (string | number)}`

/** A product groups variants. Use `satisfies ProductConfig<typeof projects>` to check project references across files. */
export interface ProductConfig<
  Projects extends MatrixConfig['projects'] = MatrixConfig['projects'],
  // Compare products by their allowed keys, not by the assignability of the project maps.
  Key extends ProjectKeys<Projects> = ProjectKeys<Projects>,
> extends TargetLabelConfig {
  /** Stable product identifier. Defaults to the product key. */
  id?: string
  /** Display name. Defaults to the product key. */
  name?: string
  /** Slug. Defaults to the product key. */
  slug?: string
  /** Base application identifier. */
  appId?: string
  /** Release version, falling back to the selected project's package.json version. */
  version?: string
  /** Additional environment contracts for this product. Root fields cannot be redeclared. */
  envSchema?: EnvSchema
  /** Base environment variables for every environment. */
  env?: ConfigEnvMap
  /** Product-scoped environment overrides loaded by c12's `$env` mechanism. */
  $env?: Record<string, EnvironmentConfig>
  /** Environment-specific identity suffixes. */
  suffixes?: Record<string, SuffixConfig>
  /** Project references use string keys, including numeric keys such as `42` referenced as `'42'`. */
  variants: Record<string, VariantConfig<Key>>
}

/** Configuration for one named environment. */
export interface EnvironmentConfig {
  /** Environment variables merged over the parent scope. */
  env?: ConfigEnvMap
}

/** Root Matrix configuration. */
export interface MatrixConfig extends TargetLabelConfig {
  /** Flat environment contracts shared by all products; prefixes still control exposure. */
  envSchema?: EnvSchema
  /** Global environment-specific identity suffixes. */
  suffixes?: Record<string, SuffixConfig>
  /** Base environment variables shared by all products. */
  env?: ConfigEnvMap
  /** Global environment overrides loaded by c12's `$env` mechanism. */
  $env?: Record<string, EnvironmentConfig>
  /** Reusable projects. */
  projects: Record<string, ProjectConfig>
  /** Products composed from the projects above. */
  products: Record<string, ProductConfig>
  /** Output artifact configuration. */
  artifacts?: { root?: string, retention?: { keep?: number } }
}

/** Built-in environment names offered by Matrix. Custom names can be added with `$env`. */
export const MATRIX_ENVIRONMENTS = ['development', 'staging', 'production'] as const

/** A built-in Matrix environment name. */
export type MatrixEnvironment = typeof MATRIX_ENVIRONMENTS[number]

/** Target after defaults and variant overrides have been resolved. */
export type NormalizedTarget = Omit<CommandTarget, 'outputDir' | 'dependsOn' | 'artifacts'> & { name: string, continuous: boolean, nodeEnv: NodeEnvironment, outputDir: string, artifacts?: NormalizedArtifactConfig, dependsOn: TargetDependency[] }

/** Project after its target definitions have been normalized. */
export type NormalizedProject = Omit<ProjectConfig, 'targets'> & { id: string, targets: Record<string, NormalizedTarget> }

/** Variant after its project targets and overrides have been normalized. */
export type NormalizedVariant = Omit<Exclude<VariantConfig, string>, 'targets'> & { id: string, project: string, targets: Record<string, NormalizedTarget> }

/** Product after identity defaults and variant definitions have been normalized. */
export type NormalizedProduct = Omit<ProductConfig, 'variants' | 'id' | 'name' | 'slug'> & { id: string, name: string, slug: string, key: string, variants: Record<string, NormalizedVariant> }

/** One executable task in an {@link ExecutionPlan}. */
export interface ExecutionTask {
  /** Stable task identifier. */
  id: string
  /** Product key that owns the task. */
  product: string
  /** Variant key that owns the task. */
  variant: string
  /** Referenced project key. */
  project: string
  /** Absolute project directory. */
  projectRoot: string
  /** Target name. */
  target: string
  /** Explicit shared type collection policy for dist. */
  typegen?: boolean
  /** Resolved display name. */
  name: string
  /** Resolved slug. */
  slug: string
  /** Resolved application identifier, when configured. */
  appId?: string
  /** Resolved release version, when available. */
  version?: string
  /** Command or ordered commands to execute. */
  command: string | string[]
  /** Working directory for the command. */
  cwd: string
  /** Environment passed to the command. */
  env: EnvMap
  /** Whether the command is expected to remain running. */
  continuous: boolean
  /** Resolved artifact settings. */
  artifacts?: NormalizedArtifactConfig
  /** Readiness probe, when configured. */
  readyWhen?: { type: 'port', host?: string, port: number, timeout?: number }
  /** Absolute output directory. */
  outputDir: string
  /** Resolved task dependencies and their completion conditions. */
  dependsOn: Array<{ id: string, condition: 'completed' | 'ready' }>
}

/** Preparation commands carrying the complete execution context. */
export interface ProjectPreparation {
  id: string
  project: string
  command: CommandTarget['command']
  cwd: string
  env: EnvMap
  /** Run immediately before this task; omitted for an explicit prepare invocation. */
  beforeTask?: string
}

/** Ordered executable tasks and their shared artifact destination. */
export interface ExecutionPlan {
  /** Immutable input contexts, captured before preparation; failures are raised only when used. */
  contexts?: Readonly<Record<string, { readonly env: Readonly<EnvMap> } | { readonly error: unknown }>>
  /** Internal contract passed to child build adapters; omitted from CLI plan JSON. */
  envSchema?: EnvSchema
  /** Value-free adapter metadata for products extending the root schema. */
  productSchemas?: ReadonlyMap<string, string>
  /** Environment selected for this plan. */
  envName: string
  /** Tasks in dependency-safe execution order. */
  tasks: ExecutionTask[]
  /** Context preparations in execution order; never deduplicated by project. */
  preparations?: ProjectPreparation[]
  /** Absolute root directory for generated artifacts. */
  artifactsRoot: string
  artifactRetention: number
}

/** Input accepted by {@link createExecutionPlan}. */
export interface CreateExecutionPlanInput {
  /** Resolved root-level configuration values used by planning. */
  config: { artifacts?: { root?: string, retention?: { keep?: number } }, env?: EnvMap, envSchema?: EnvSchema, suffixes?: Record<string, SuffixConfig> }
  /** Normalized projects keyed by project name. */
  projects: Record<string, Pick<ProjectConfig, 'root' | 'prepare'>>
  /** Normalized products keyed by product name. */
  products: Record<string, NormalizedProduct>
  /** External process environment to merge into each task. */
  externalEnv?: EnvMap
  /** Directory containing the Matrix configuration. */
  cwd: string
  /** Products to include in the plan. */
  productNames: string[]
  /** Optional variant filter. */
  variantNames?: string[]
  /** Target to execute for each selected variant. */
  target: string
  /** Environment used to resolve identity suffixes. */
  envName: string
}
