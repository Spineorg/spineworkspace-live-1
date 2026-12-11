import { useEffect, useState } from 'react'
import { Package } from 'lucide-react'

const worldVector = (slug: string) => `https://cdn.worldvectorlogo.com/logos/${slug}.svg`
const simpleIcon = (slug: string) => `https://cdn.simpleicons.org/${slug}`
const brands: Record<string, string[]> = {
  salesforce: [worldVector('salesforce-2')], hubspot: [worldVector('hubspot-1')], slack: [worldVector('slack-new-logo')],
  notion: [worldVector('notion-2')], 'google-drive': [simpleIcon('googledrive')], zendesk: [worldVector('zendesk-2')],
  chatgpt: [worldVector('openai-1')], claude: [worldVector('anthropic-1')], gemini: [simpleIcon('google')],
  cursor: [simpleIcon('cursor')], 'github-copilot': [simpleIcon('githubcopilot')], 'microsoft-365-copilot': [worldVector('microsoft-1')],
  windsurf: [simpleIcon('windsurf')], perplexity: [simpleIcon('perplexity')], grok: [simpleIcon('x')],
  github: [simpleIcon('github')], stripe: [simpleIcon('stripe')], google: [simpleIcon('google')],
  jira: [simpleIcon('jira')], linear: [simpleIcon('linear')], quickbooks: [simpleIcon('quickbooks')], gmail: [simpleIcon('gmail')],
  microsoft: [worldVector('microsoft-1')], openai: [worldVector('openai-1')], anthropic: [worldVector('anthropic-1')],
}
const aliases: Record<string, string> = {
  'mcp-salesforce': 'salesforce', 'mcp-slack': 'slack', 'mcp-notion': 'notion', 'mcp-github': 'github', 'mcp-stripe': 'stripe',
  'spine-network-chatgpt': 'chatgpt', 'spine-network-claude': 'claude', 'spine-network-gemini': 'gemini', 'spine-network-cursor': 'cursor',
  'spine-network-grok': 'grok', 'spine-network-perplexity': 'perplexity', 'spine-network-windsurf': 'windsurf',
  'spine-network-vscode': 'github-copilot', 'spine-network-microsoft-365-copilot': 'microsoft-365-copilot',
  'ai-provider-openai': 'openai', 'ai-provider-anthropic': 'anthropic', 'ai-provider-google': 'google', 'ai-provider-xai': 'grok',
}
export function resolveBrand(value: string) {
  const id = value.toLowerCase().replaceAll('_', '-').replaceAll(' ', '-').replace(/[^a-z0-9-]/g, '')
  if (brands[id]) return id
  if (aliases[id]) return aliases[id]
  if (id.includes('salesforce')) return 'salesforce'
  if (id.includes('hubspot')) return 'hubspot'
  if (id.includes('slack')) return 'slack'
  if (id.includes('notion')) return 'notion'
  if (id.includes('openai') || id.includes('chatgpt')) return 'chatgpt'
  if (id.includes('anthropic') || id.includes('claude')) return 'claude'
  if (id.includes('gemini')) return 'gemini'
  if (id.includes('github') && id.includes('copilot')) return 'github-copilot'
  if (id.includes('copilot') || id.includes('microsoft')) return 'microsoft-365-copilot'
  if (id.includes('perplexity')) return 'perplexity'
  if (id.includes('windsurf')) return 'windsurf'
  if (id.includes('grok') || id.includes('xai')) return 'grok'
  return id
}
export function BrandLogo({ id, name, size = 'md' }: { id: string; name?: string; size?: 'sm' | 'md' | 'lg' }) {
  const brandId = resolveBrand(id)
  const sources = brands[brandId] ?? []
  const [index, setIndex] = useState(0)
  useEffect(() => { setIndex(0) }, [brandId])
  if (!sources.length || index >= sources.length) return <span className={`brand-logo brand-${size} brand-fallback`} role="img" aria-label={`${name || id} logo unavailable`}><Package size={16} /></span>
  return <span className={`brand-logo brand-${size} brand-${brandId}`}><img src={sources[index]} alt={`${name || id} logo`} loading="lazy" onError={() => setIndex(value => value + 1)} /></span>
}
