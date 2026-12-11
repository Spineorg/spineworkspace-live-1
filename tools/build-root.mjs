import { cpSync, mkdirSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const output = resolve(root, 'dist')
rmSync(output, { recursive: true, force: true })
mkdirSync(output, { recursive: true })
cpSync(resolve(root, 'apps/platform/dist/boot.js'), resolve(output, 'boot.js'))
cpSync(resolve(root, 'apps/platform/dist/public'), resolve(output, 'public'), { recursive: true })
console.log(JSON.stringify({ boot: 'dist/boot.js', public: 'dist/public/index.html' }))
