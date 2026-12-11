import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const root = new URL('..', import.meta.url).pathname
const groups = ['apps', 'services', 'packages']
const packages = []
for (const group of groups) {
  const { readdirSync } = await import('node:fs')
  for (const name of readdirSync(join(root, group), { withFileTypes: true })) {
    if (!name.isDirectory()) continue
    const path = `${group}/${name.name}/package.json`
    // Like pnpm's workspace globs, only folders with a package.json are packages (services/conformance and
    // services/tenants hold shared source fragments from the platform import).
    if (!existsSync(join(root, path))) continue
    const source = readFileSync(join(root, path), 'utf8')
    const manifest = JSON.parse(source)
    packages.push({ name: manifest.name, version: manifest.version, path, private: manifest.private === true, checksum: `sha256:${createHash('sha256').update(source).digest('hex')}` })
  }
}
packages.sort((a, b) => a.name.localeCompare(b.name))
const sbom = {
  bomFormat: 'CycloneDX',
  specVersion: '1.6',
  serialNumber: `urn:uuid:${createHash('sha256').update(JSON.stringify(packages)).digest('hex').slice(0, 32)}`,
  version: 1,
  metadata: { component: { type: 'application', name: 'spineworkspace-live', version: '1.0.0' } },
  components: packages,
}
writeFileSync(join(root, 'release/sbom.json'), JSON.stringify(sbom, null, 2) + '\n')
console.log(JSON.stringify({ packages: packages.length, sbom: 'release/sbom.json' }, null, 2))
