export function isGovernedExecutionPreview() {
  return process.env.GOVERNED_EXECUTION_PREVIEW === '1' && process.env.NODE_ENV !== 'production' && process.env.REPLIT_DEPLOYMENT !== '1'
}
