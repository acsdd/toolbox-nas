/**
 * Announcement routes: status, manual run, and webhook target management.
 *
 * A route module (Phase 0 seam) — the orchestrator registers it in buildApp's
 * `routes` option, so this file never needs to touch server.ts.
 */
import type { FastifyInstance } from 'fastify'
import type { Services } from '../services.js'

export async function announceRoutes(app: FastifyInstance, services: Services) {
  app.get('/api/announce', async () => services.announceStatus())
  app.post('/api/announce/run', async () => services.announceRunNow())
  app.post('/api/announce/enable', async (request) => services.announceEnable(request.body))
  app.post('/api/announce/targets', async (request) => services.announceAddTarget(request.body))
  app.delete('/api/announce/targets/:index', async (request) =>
    services.announceRemoveTarget((request.params as { index: string }).index)
  )
}
