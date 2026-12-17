// Keep the same allowlist in the Platform server and the Workbench Nginx image.
export function withClerkPolicy(original, host = 'clerk.spineworkspace.com') {
  if (host.length > 253 || !host.includes('.') ||
      !host.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))) {
    throw new Error('Expected a DNS hostname for CLERK_FRONTEND_HOST')
  }
  const clerk = 'https://' + host
  const challenges = 'https://challenges.cloudflare.com https://*.protect.clerk.com'
  const policy = [
    "script-src 'self' " + clerk + ' ' + challenges,
    "worker-src 'self' blob:",
    "frame-src 'self' " + clerk + ' ' + challenges,
  ].join('; ') + ';'
  const updated = original.replace("script-src 'self';", policy)
  if (updated === original) throw new Error('Missing baseline script policy')
  return updated
}
