import { mkdir, symlink, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, it } from 'vitest'
import { fixtureFingerprint } from '../../scripts/pack-fixtures.mjs'
import { temporaryDirectory } from '../helpers/temporary-directory.js'

it('fingerprints artifact files and directory links without following them', async () => {
  const root = await temporaryDirectory('matrix-fingerprint-')
  const output = path.join(root, '.output')
  const dependencies = path.join(output, 'dependencies')
  const external = path.join(root, 'external')
  await mkdir(dependencies, { recursive: true })
  await mkdir(external)
  const file = path.join(dependencies, 'index.js')
  const link = path.join(output, 'alias')
  await writeFile(file, 'first')
  await symlink(external, link, 'junction')
  const original = fixtureFingerprint(output)
  await writeFile(path.join(external, 'outside.js'), 'outside the artifact')
  expect(fixtureFingerprint(output)).toBe(original)
  await unlink(link)
  await symlink(dependencies, link, 'junction')
  const repointed = fixtureFingerprint(output)
  expect(repointed).not.toBe(original)
  await writeFile(file, 'second')
  expect(fixtureFingerprint(output)).not.toBe(repointed)
})
