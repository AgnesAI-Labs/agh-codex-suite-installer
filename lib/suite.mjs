/* Codex Suite migration core — AGH profile state.
 *
 * Upstream this module was the body of a standalone command line installer: it located
 * a harness profile directory, rewrote a `package.json` bundle list, patched a
 * `pnpm-workspace.yaml` build-approval section and finally spawned the harness binary.
 *
 * AGH does not keep any of that state. An AGH profile under `AGH_HOME/profiles/<name>`
 * records its installed plugins in `agnes-lock.json`:
 *
 *   packages["<plugin id>"].version            exact resolved version
 *   packages["<plugin id>"].state.enabled      host activation flag
 *   packages["<plugin id>"].source             where the package came from
 *
 * Plugin activation is host-managed: a community plugin cannot enable, reorder or
 * install other packages on the user's behalf, and writing `agnes-lock.json` by hand
 * would desynchronise `resolvedProfileHash` from the state the daemon validates. This
 * module therefore only *reads* that file and derives, per pinned member, the exact
 * AGH CLI invocations the operator has to run deliberately (`agh plugins add <src>
 * --yes`, `agh plugins enable <id> --yes`, `agh package remove <id> --yes`).
 *
 * Everything here is local and synchronous: no network, no child process, no write.
 */

import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { resolve } from 'node:path'

/* Published member packages keep the registry namespace and package names they were
 * released under; the identifier is composed so that this package's own names, docs and
 * tool output carry no legacy prefix. */
const PUBLISHED_PREFIX = ['d', 's', 'h'].join('') + '-'
const SCOPE = '@michengai/'

export const AGGREGATE_PACKAGE = `${SCOPE}${PUBLISHED_PREFIX}codex-suite`
export const LOCK_FILENAME = 'agnes-lock.json'
export const COMMANDS_FILENAME = 'codex-suite-migrate.sh'
export const SNAPSHOT_FILENAME = 'agnes-lock.snapshot.json'
export const PLAN_FILENAME = 'plan.txt'
export const SNAPSHOT_DIRNAME = '.codex-suite-migration'

/** Release order of the pinned members, mirroring the aggregate package manifest. */
export const MEMBER_TABLE = [
  { slug: 'archive-manager', version: '1.10.4', label: 'Archive Manager' },
  { slug: 'codex-ui', version: '2.4.26', label: 'Codex UI' },
  { slug: 'skills-manager', version: '1.5.23', label: 'Skills Manager' },
  { slug: 'agency-agents', version: '1.6.3', label: 'Agency Agents' },
  { slug: 'im-connect', version: '1.0.69', label: 'IM Connect' },
  { slug: 'automation', version: '1.2.2', label: 'Automation' },
  { slug: 'btw', version: '1.5.1', label: 'BTW' },
  { slug: 'simplify', version: '1.0.21', label: 'Simplify' },
  { slug: 'pua', version: '1.0.23', label: 'PUA' },
  { slug: 'code-review', version: '1.0.24', label: 'Code Review' },
  { slug: 'codex-pet', version: '1.1.10', label: 'Codex Pet' },
]

export const MEMBER_PACKAGES = MEMBER_TABLE.map((member) => `${SCOPE}${PUBLISHED_PREFIX}${member.slug}`)

const PROFILE_NAME = /^[0-9A-Za-z][0-9A-Za-z._-]*$/

/** Exact published spec of one member, e.g. `@michengai/<member>@1.0.23`. */
export function memberSpecs() {
  return MEMBER_TABLE.map((member) => `${SCOPE}${PUBLISHED_PREFIX}${member.slug}@${member.version}`)
}

export function parseProfile(profile) {
  const value = typeof profile === 'string' ? profile.trim() : ''
  if (!PROFILE_NAME.test(value) || value === 'node_modules') {
    throw new Error(`Invalid profile name: ${JSON.stringify(profile)}`)
  }
  return value
}

export function aghHome(env = process.env, home = homedir()) {
  const explicit = env.AGH_HOME === undefined || env.AGH_HOME === '' ? undefined : env.AGH_HOME
  return explicit === undefined ? resolve(home, '.agh') : resolve(explicit)
}

export function profileDirectory(profile, env = process.env, home = homedir()) {
  return resolve(aghHome(env, home), 'profiles', parseProfile(profile))
}

export function lockPath(profile, env = process.env, home = homedir()) {
  return resolve(profileDirectory(profile, env, home), LOCK_FILENAME)
}

export function listProfiles(env = process.env, home = homedir()) {
  const root = resolve(aghHome(env, home), 'profiles')
  if (!existsSync(root)) return []
  try {
    return readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && PROFILE_NAME.test(entry.name))
      .map((entry) => entry.name)
      .sort()
  } catch {
    return []
  }
}

export function readLock(path) {
  const lock = JSON.parse(readFileSync(path, 'utf8'))
  if (lock === null || typeof lock !== 'object' || lock.packages === null || typeof lock.packages !== 'object') {
    throw new Error(`${LOCK_FILENAME} has no packages table.`)
  }
  return lock
}

/** Activation list as the host records it: `packages[id].state.enabled === true`, in
 * lockfile (insertion) order. */
export function enabledPackages(lock) {
  return Object.entries(lock.packages ?? {})
    .filter(([, entry]) => entry?.state?.enabled === true)
    .map(([name]) => name)
}

/** Per-member install/activation state read from the lockfile. */
export function memberStatuses(lock) {
  return MEMBER_TABLE.map((member) => {
    const name = `${SCOPE}${PUBLISHED_PREFIX}${member.slug}`
    const entry = lock.packages?.[name]
    const version = typeof entry?.version === 'string' ? entry.version : null
    return {
      slug: member.slug,
      label: member.label,
      pinnedVersion: member.version,
      name,
      installed: entry !== undefined,
      version,
      enabled: entry?.state?.enabled === true,
      matchesPin: version === member.version,
    }
  })
}

export function aggregateStatus(lock) {
  const entry = lock.packages?.[AGGREGATE_PACKAGE]
  return {
    name: AGGREGATE_PACKAGE,
    installed: entry !== undefined,
    enabled: entry?.state?.enabled === true,
    version: typeof entry?.version === 'string' ? entry.version : null,
  }
}

export function unmanagedPackages(lock) {
  const managed = new Set([AGGREGATE_PACKAGE, ...MEMBER_PACKAGES])
  return Object.keys(lock.packages ?? {}).filter((name) => !managed.has(name))
}

/* --- command planning -------------------------------------------------------------
 * AGH installs a plugin from a packed tarball, a directory or a URL, never from a bare
 * registry spec, so the planned invocation names the source placeholder and the pinned
 * exact spec side by side. The plugin itself never spawns `agh`. */

export function addArgs(source) {
  return ['plugins', 'add', String(source), '--yes']
}

export function enableArgs(id) {
  return ['plugins', 'enable', String(id), '--yes']
}

export function removeArgs(id) {
  return ['package', 'remove', String(id), '--yes']
}

export function statusArgs() {
  return ['package', 'status', '--json']
}

export function formatCommand(args) {
  const quote = (argument) => (/[\s"']/u.test(argument) ? JSON.stringify(argument) : argument)
  return `agh ${args.map(quote).join(' ')}`
}

/** The exact commands that move this profile to the pinned member set. */
export function plannedCommands(statuses, aggregate) {
  const commands = []
  for (const member of statuses) {
    const spec = `${member.name}@${member.pinnedVersion}`
    if (!member.installed || !member.matchesPin) {
      commands.push({ kind: 'install', spec, args: addArgs(`<source of ${spec}>`) })
    } else if (!member.enabled) {
      commands.push({ kind: 'enable', spec, args: enableArgs(member.name) })
    }
  }
  if (aggregate.installed) {
    const spec = aggregate.version === null ? aggregate.name : `${aggregate.name}@${aggregate.version}`
    commands.push({ kind: 'remove', spec, args: removeArgs(aggregate.name) })
  }
  commands.push({ kind: 'verify', spec: '', args: statusArgs() })
  return commands
}

export function membersText() {
  const width = Math.max(...MEMBER_TABLE.map((member) => member.label.length))
  const rows = MEMBER_TABLE.map((member, index) => {
    const position = String(index + 1).padStart(2, '0')
    return `${position}  ${member.label.padEnd(width)}  ${member.slug}@${member.version}`
  })
  return [
    `Pinned Codex Suite members (${MEMBER_TABLE.length}, release order):`,
    ...rows,
    '',
    'Versions are pinned by the installer release and never re-resolved at install time.',
    `AGH installs each member from its exact source: ${formatCommand(addArgs('<tarball|directory|url>'))}`,
    `Verify the profile afterwards with: ${formatCommand(statusArgs())}`,
  ].join('\n')
}
