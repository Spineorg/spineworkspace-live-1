export function validateReplitConfig(config) {
  if (/^\s*</.test(config) || /<!doctype\s+html|<\/?(?:html|head|body)\b/i.test(config)) {
    throw new Error('Invalid .replit: expected TOML but received HTML; restore the repository configuration')
  }
  if (!/^entrypoint\s*=\s*"apps\/platform\/src\/main\.tsx"\s*$/m.test(config)) {
    throw new Error('Invalid .replit: Platform entrypoint is missing')
  }
  const externalPorts = (config.match(/^\s*externalPort\s*=/gm) || []).length
  if (externalPorts !== 1) throw new Error(`Autoscale requires exactly one externalPort; found ${externalPorts}`)
  if (!/^\s*localPort\s*=\s*3000\s*$/m.test(config)) throw new Error('Platform localPort 3000 is required')
  if (!/^\s*replitManagedMigrations\s*=\s*false\s*$/m.test(config)) {
    throw new Error('Production migrations must remain explicitly governed')
  }
  return { externalPorts }
}
