import { getSessionToken } from './auth'
import { workbenchPlatformUrl } from './api-origin'
import { createKnowledgeClient } from './knowledge-client'

export const knowledgeClient = createKnowledgeClient({ baseUrl: workbenchPlatformUrl, getSessionToken })
