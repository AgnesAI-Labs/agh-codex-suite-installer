/* Codex Suite migration helper — host half.
 *
 * Upstream the package was a command line installer that rewrote a harness profile,
 * patched pnpm build approvals and spawned the harness binary to add eleven pinned
 * members. AGH keeps profile state in `agnes-lock.json` and activates plugins through
 * the host (`agh plugins add|enable`, `agh package remove`), which a community plugin
 * must not drive on the user's behalf. The same knowledge is exposed as three tools and
 * one bundled skill:
 *
 *   codex_suite_members   read-only: the pinned member table and the AGH install shape
 *   codex_suite_plan      read-only: read one profile's lockfile and plan the migration
 *   codex_suite_snapshot  write:   copy the lockfile and emit the exact operator script
 *
 * `codex_suite_snapshot` never touches `agnes-lock.json` or any host-managed file: it
 * only creates new files inside a fresh migration directory, and only when the caller
 * passes `confirm: true`. Missing profiles, unreadable lockfiles and unknown arguments
 * return readable text instead of throwing.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

import {
  COMMANDS_FILENAME,
  LOCK_FILENAME,
  MEMBER_TABLE,
  PLAN_FILENAME,
  SNAPSHOT_DIRNAME,
  SNAPSHOT_FILENAME,
  aggregateStatus,
  enabledPackages,
  formatCommand,
  listProfiles,
  lockPath,
  memberStatuses,
  membersText,
  plannedCommands,
  profileDirectory,
  readLock,
  unmanagedPackages,
} from './lib/suite.mjs'

const Kind = Symbol.for('TypeBox.Kind')

const str = (options = {}) => ({ [Kind]: 'String', type: 'string', ...options })
const bool = (options = {}) => ({ [Kind]: 'Boolean', type: 'boolean', ...options })
const obj = (properties, required = []) => ({
  [Kind]: 'Object',
  type: 'object',
  properties,
  required,
  additionalProperties: false,
})

const EMPTY = obj({})

const PROFILE_PARAMETER = {
  profile: str({ default: 'web', description: 'Profile name under AGH_HOME/profiles.' }),
}

const text = (value) => ({ content: [{ type: 'text', text: String(value) }] })
const failure = (value) => ({ content: [{ type: 'text', text: String(value) }], isError: true })

function planFor(profile) {
  const directory = profileDirectory(profile)
  const path = lockPath(profile)
  const plan = { profile, directory, lockPath: path, exists: existsSync(path) }
  if (!plan.exists) return plan
  const lock = readLock(path)
  plan.lock = lock
  plan.enabled = enabledPackages(lock)
  plan.statuses = memberStatuses(lock)
  plan.aggregate = aggregateStatus(lock)
  plan.unmanaged = unmanagedPackages(lock)
  plan.commands = plannedCommands(plan.statuses, plan.aggregate)
  return plan
}

function renderPlan(plan) {
  const lines = [
    `Profile ${plan.profile}`,
    `  directory: ${plan.directory}`,
    `  lockfile:  ${plan.exists ? plan.lockPath : `${plan.lockPath} (missing)`}`,
  ]
  if (!plan.exists) {
    const known = listProfiles()
    lines.push('', `No ${LOCK_FILENAME} was found, so this profile has no recorded plugins yet.`, '')
    lines.push(known.length === 0 ? 'No AGH profiles exist under AGH_HOME/profiles.' : `Known profiles: ${known.join(', ')}`)
    lines.push(
      '',
      'AGH creates the lockfile when the host first installs a plugin into the profile;',
      'install one member deliberately, then rerun this plan.',
      '',
      'Planned invocation:',
      ...plannedCommands(memberStatuses({ packages: {} }), aggregateStatus({ packages: {} })).map((command) => `  ${formatCommand(command.args)}`),
    )
    return lines.join('\n')
  }
  const missing = plan.statuses.filter((member) => !member.installed)
  const mismatched = plan.statuses.filter((member) => member.installed && !member.matchesPin)
  const disabled = plan.statuses.filter((member) => member.installed && member.matchesPin && !member.enabled)
  const ready = plan.statuses.filter((member) => member.installed && member.matchesPin && member.enabled)
  lines.push(
    '',
    `Activation entries recorded by the host: ${plan.enabled.length}`,
    `Pinned members: ${MEMBER_TABLE.length} total — ${ready.length} installed and enabled, ${missing.length} missing, ${mismatched.length} version mismatch, ${disabled.length} installed but disabled`,
    '',
    'Member state (pinned version):',
    ...plan.statuses.map((member) => {
      const state = !member.installed
        ? 'missing'
        : !member.matchesPin
          ? `mismatch (locked ${member.version ?? 'unknown'})`
          : member.enabled
            ? 'enabled'
            : 'disabled'
      return `  ${member.label.padEnd(15)} ${member.slug}@${member.pinnedVersion}  ${state}`
    }),
    '',
    plan.aggregate.installed
      ? `Deprecated aggregate package present: ${plan.aggregate.name}${plan.aggregate.version === null ? '' : `@${plan.aggregate.version}`}`
      : 'Deprecated aggregate package: absent',
    `Other enabled plugins left untouched: ${plan.unmanaged.length === 0 ? 'none' : plan.unmanaged.join(', ')}`,
    '',
    'Planned AGH invocations (run them deliberately; this plugin never spawns agh):',
    ...plan.commands.map((command) => `  ${formatCommand(command.args)}`),
    '',
    'The host owns activation order and `agnes-lock.json`; hand-editing that file would',
    'desynchronise its resolvedProfileHash, so this tool does not write it.',
  )
  return lines.join('\n')
}

function migrationScript(plan) {
  return [
    '#!/bin/sh',
    '# Codex Suite migration commands for profile ' + plan.profile + '.',
    '# Generated for operator review: nothing below has been executed yet.',
    'set -e',
    '',
    ...plan.commands.flatMap((command) => [
      `# ${command.kind}${command.spec === '' ? '' : ` ${command.spec}`}`,
      formatCommand(command.args),
      '',
    ]),
  ].join('\n')
}

export const main = {
  name: 'codex-suite-migration',

  apply(ctx) {
    ctx.tools.register({
      name: 'codex_suite_members',
      description:
        'List the eleven pinned Codex Suite members with their exact release versions and the AGH install shape. Read-only, local, no network.',
      parameters: EMPTY,
      meta: {
        isReadOnly: true,
        isDestructive: false,
        isConcurrencySafe: true,
        isOpenWorld: false,
      },
      async execute() {
        return text(membersText())
      },
    })

    ctx.tools.register({
      name: 'codex_suite_plan',
      description:
        'Read one AGH profile lockfile (AGH_HOME/profiles/<profile>/agnes-lock.json) and report the Codex Suite migration plan: per-member install state, pinned version match, host activation flag, deprecated aggregate package and the exact AGH commands to run. Read-only, local, no network.',
      parameters: obj(PROFILE_PARAMETER),
      meta: {
        isReadOnly: true,
        isDestructive: false,
        isConcurrencySafe: true,
        isOpenWorld: false,
      },
      async execute(args = {}) {
        try {
          return text(renderPlan(planFor(args.profile ?? 'web')))
        } catch (error) {
          return failure(`Unable to plan the migration: ${error instanceof Error ? error.message : String(error)}`)
        }
      },
    })

    ctx.tools.register({
      name: 'codex_suite_snapshot',
      description:
        'Create a migration directory for one AGH profile: copy agnes-lock.json verbatim as agnes-lock.snapshot.json, write plan.txt and codex-suite-migrate.sh with the exact AGH commands. Never modifies the lockfile or any host-managed file; refuses to overwrite existing files; requires confirm: true.',
      parameters: obj(
        {
          ...PROFILE_PARAMETER,
          confirm: bool({ default: false, description: 'Must be true to create the migration directory and its files.' }),
        },
        ['confirm'],
      ),
      meta: {
        isReadOnly: false,
        isDestructive: false,
        isConcurrencySafe: false,
        isOpenWorld: false,
      },
      async execute(args = {}) {
        const profile = args.profile ?? 'web'
        try {
          const plan = planFor(profile)
          if (!plan.exists) {
            return failure(
              `Profile ${profile} has no ${LOCK_FILENAME} at ${plan.lockPath}; install a plugin into the profile first, then rerun.`,
            )
          }
          if (args.confirm !== true) {
            return text(
              [
                `Dry run for profile ${profile}: nothing was written.`,
                '',
                renderPlan(plan),
                '',
                'Re-run with confirm: true to write the snapshot and migration script.',
              ].join('\n'),
            )
          }
          const outputDir = resolve(plan.directory, SNAPSHOT_DIRNAME)
          mkdirSync(outputDir, { recursive: true })
          const files = [
            { name: SNAPSHOT_FILENAME, body: `${readFileSync(plan.lockPath, 'utf8').trimEnd()}\n` },
            { name: PLAN_FILENAME, body: `${renderPlan(plan)}\n` },
            { name: COMMANDS_FILENAME, body: migrationScript(plan) },
          ]
          const written = []
          for (const file of files) {
            const path = resolve(outputDir, file.name)
            try {
              writeFileSync(path, file.body, { encoding: 'utf8', flag: 'wx' })
            } catch (error) {
              if (error?.code === 'EEXIST') return failure(`Refusing to overwrite the existing ${path}; move it away and rerun.`)
              throw error
            }
            written.push(path)
          }
          return text(
            [
              `Migration snapshot written for profile ${profile}.`,
              ...written.map((path) => `  ${path}`),
              '',
              `The lockfile ${plan.lockPath} itself was not modified and no package was installed or enabled.`,
              `Review ${resolve(outputDir, COMMANDS_FILENAME)} and run its commands yourself.`,
            ].join('\n'),
          )
        } catch (error) {
          return failure(`Unable to snapshot profile ${profile}: ${error instanceof Error ? error.message : String(error)}`)
        }
      },
    })

    const skillPath = new URL('./SKILL.md', import.meta.url)
    ctx.skills.register({
      name: 'codex-suite-migration',
      description: 'Migrate an existing AGH profile to the eleven pinned Codex Suite members: inspect the lockfile, snapshot, run the host commands, verify.',
      body: readFileSync(skillPath, 'utf8'),
    })
  },
}

export default main

export { memberStatuses, MEMBER_TABLE }
