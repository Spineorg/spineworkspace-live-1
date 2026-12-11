import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'

const root = new URL('..', import.meta.url).pathname
const pruned = new Set(['.git', 'node_modules', 'vendor', '.venv', 'venv', 'target', 'dist', 'build', '.next', '.turbo', 'coverage', '.playwright-cli', 'playwright-report', 'test-results'])
const dependencyFiles = new Set(['package.json', 'package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'yarn.lock', 'requirements.txt', 'requirements-dev.txt', 'pyproject.toml', 'Pipfile', 'Pipfile.lock', 'poetry.lock', 'uv.lock', 'go.mod', 'go.sum', 'Cargo.toml', 'Cargo.lock', 'Gemfile', 'Gemfile.lock', 'pom.xml', 'build.gradle', 'build.gradle.kts', 'composer.json', 'composer.lock', 'packages.config', 'Directory.Packages.props'])
const vulnerablePairs = [
  ['@babel/core', '7.28.5'], ['@hono/node-server', '1.19.19'], ['@humanfs/node', '0.16.7'],
  ['ajv', '6.12.6'], ['brace-expansion', '1.1.12'], ['brace-expansion', '2.0.2'],
  ['cross-spawn', '7.0.6'], ['esbuild', '0.18.20'], ['flatted', '3.3.3'],
  ['js-yaml', '4.1.1'], ['lodash', '4.17.21'], ['minimatch', '3.1.2'],
  ['minimatch', '9.0.5'], ['minimatch', '9.0.9'], ['nanoid', '3.3.11'],
  ['picomatch', '2.3.1'], ['picomatch', '4.0.3'], ['postcss', '8.5.6'],
  ['postcss-selector-parser', '6.1.2'], ['rollup', '4.55.1'], ['source-map-js', '1.2.1'],
  ['vite', '7.3.0'], ['zod', '4.3.5'],
]

function walk(directory) {
  const files = []
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!pruned.has(entry.name)) files.push(...walk(join(directory, entry.name)))
    } else if (dependencyFiles.has(entry.name) || entry.name.endsWith('.csproj')) {
      files.push(join(directory, entry.name))
    }
  }
  return files
}

test('dependency manifests exclude every reported vulnerable package version', () => {
  const files = walk(root)
  assert(files.length >= 23, 'the complete workspace manifest tree must be scanned')
  assert.equal(files.filter(path => basename(path) === 'package-lock.json' || basename(path) === 'npm-shrinkwrap.json').length, 0, 'use the pnpm workspace lockfile instead of stale nested npm locks')
  const hits = []
  for (const path of files) {
    const content = readFileSync(path, 'utf8')
    for (const [name, version] of vulnerablePairs) {
      const references = [`${name}@${version}`, `"${name}": "${version}"`, `"${name}": "^${version}"`, `"${name}": "~${version}"`, `${name}: ${version}`]
      if (references.some(reference => content.includes(reference))) hits.push({ path, name, version })
    }
  }
  assert.deepEqual(hits, [])
})
