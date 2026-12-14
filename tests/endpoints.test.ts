import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { GetTicketInputSchema } from '../src/schemas/index.js';
import { createClient, startServer } from './helpers.js';

// osticket-api-endpoints 3.0.0 serves every endpoint below /api/tickets/...
describe('API endpoints (osticket-api-endpoints 3.x)', () => {
  it('calls the /api/tickets/... route of every operation', async () => {
    const server = await startServer((_req, res) => res.end('[]'));
    try {
      const { client } = createClient(server.url);

      await client.getTicket('CH00072458');
      await client.searchTickets({ query: 'printer', limit: 5 });
      await client.getTicketStats();
      await client.getTicketStatuses();
      await client.updateTicket('CH00072458', { note: 'x' });
      await client.deleteTicket('CH00072458');
      await client.downloadAttachment(42);
      await client.getParentTicket('CH00072458');
      await client.getChildTickets('CH00072457');
      await client.createSubticketLink('CH00072457', 'CH00072458');
      await client.unlinkSubticket('CH00072458');

      assert.deepEqual(
        server.requests.map(({ method, url }) => `${method} ${url}`),
        [
          'GET /api/tickets/CH00072458.json',
          'GET /api/tickets/search.json?query=printer&limit=5',
          'GET /api/tickets/stats.json',
          'GET /api/tickets/statuses.json',
          'PATCH /api/tickets/CH00072458.json',
          'DELETE /api/tickets/CH00072458.json',
          'GET /api/tickets/attachments/42.json',
          'GET /api/tickets/CH00072458/parent.json',
          'GET /api/tickets/CH00072457/subtickets.json',
          'POST /api/tickets/CH00072457/subtickets.json',
          'DELETE /api/tickets/CH00072458/parent.json',
        ],
      );
    } finally {
      await server.stop();
    }
  });

  it('checks health against the stats route', async () => {
    const server = await startServer((req, res) => {
      res.writeHead(req.url === '/api/tickets/stats.json' ? 200 : 400);
      res.end('{}');
    });
    try {
      const { client } = createClient(server.url);

      assert.equal(await client.healthCheck(), true);
    } finally {
      await server.stop();
    }
  });

  it('gets a ticket by its number only, not by an internal ID', () => {
    assert.equal(GetTicketInputSchema.safeParse({ number: 'CH00072458' }).success, true);
    assert.equal(GetTicketInputSchema.safeParse({ id: 42 }).success, false);
    assert.equal(GetTicketInputSchema.safeParse({}).success, false);
  });
});
