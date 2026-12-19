import { createMcpPoolApp, TenantMcpPool } from './index'

const app = createMcpPoolApp()

export { TenantMcpPool }

export default {
  fetch: app.fetch,
}
