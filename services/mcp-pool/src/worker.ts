import { createMcpPoolApp } from './index'

const app = createMcpPoolApp()

export default {
  fetch: app.fetch,
}
