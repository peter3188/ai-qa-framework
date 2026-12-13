/**
 * Module graphs of declared (non-npm) projects, read statically from build files
 * (docs/multiplatform.md §4.3). Paths are relative to the project directory.
 */
export interface ProjectModule {
  /** Build-tool name: Gradle path `:core` or SwiftPM target `CartCore`. */
  path: string
  /** Folder of the module, relative to the project; `''` for the root project. */
  dir: string
  /** Paths of the modules this one depends on directly. */
  dependsOn: string[]
}

export interface ModuleGraph {
  modules: ProjectModule[]
  /** Globs of build configuration: a change to any of them affects every module. */
  buildFiles: string[]
}

/** Reads the module graph of one project. Throws when the build files cannot be understood. */
export interface ModuleGraphReader {
  readonly kind: 'gradle' | 'swiftpm'
  read(projectRoot: string): Promise<ModuleGraph>
}

/** Modules a change affects: every module (with the reason) or a list of module paths. */
export type ModuleSelection = { all: true; reason: string } | { all: false; modules: string[] }
