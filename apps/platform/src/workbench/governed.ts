import { getSessionToken } from './auth'
import { workbenchPlatformUrl } from './api-origin'
import { createGovernedClient } from './governed-client'

export const governedClient = createGovernedClient({ baseUrl: workbenchPlatformUrl, getSessionToken })
