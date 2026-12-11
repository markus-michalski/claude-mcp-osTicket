import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { TicketNumberSchema, UpdateTicketInputSchema } from '../src/schemas/index.js';
import { createClient, startServer } from './helpers.js';

const longest = 'A'.repeat(20);
const invalid = ['', 'CH-0001', 'CH_0001', 'CH 0001', 'Ä1', '12/34', '../1', '12?x=1', 'A'.repeat(21)];

describe('ticket numbers', () => {
  it('accepts numeric and prefixed numbers of up to 20 characters', () => {
    for (const number of ['680284', 'CH00072458', 'ch00072458', longest]) {
      assert.equal(TicketNumberSchema.safeParse(number).success, true, number);
    }
  });

  it('rejects anything that is not 1-20 ASCII letters and digits', () => {
    for (const number of invalid) {
      assert.equal(TicketNumberSchema.safeParse(number).success, false, number);
    }
  });

  it('accepts a prefixed parent ticket number on update', () => {
    for (const parentTicketNumber of ['CH00072457', longest]) {
      const result = UpdateTicketInputSchema.safeParse({ number: 'CH00072458', parentTicketNumber });

      assert.equal(result.success, true, parentTicketNumber);
    }
  });

  it('applies the same rules to the parent ticket number', () => {
    for (const parentTicketNumber of invalid) {
      const result = UpdateTicketInputSchema.safeParse({ number: 'CH00072458', parentTicketNumber });

      assert.equal(result.success, false, parentTicketNumber);
    }
  });

  it('puts a prefixed number into the request path', async () => {
    const server = await startServer((_req, res) => res.end('{}'));
    try {
      const { client } = createClient(server.url);

      await client.deleteTicket('CH00072458');
      await client.deleteTicket(longest);

      assert.deepEqual(
        server.requests.map(({ method, url }) => `${method} ${url}`),
        [
          'DELETE /api/tickets-delete.php/CH00072458.json',
          `DELETE /api/tickets-delete.php/${longest}.json`,
        ],
      );
    } finally {
      await server.stop();
    }
  });

  it('sends no request for an invalid number', async () => {
    const server = await startServer((_req, res) => res.end('{}'));
    try {
      const { client } = createClient(server.url);

      for (const number of invalid) {
        await assert.rejects(client.deleteTicket(number), /Invalid ticket number/);
      }

      assert.equal(server.requests.length, 0);
    } finally {
      await server.stop();
    }
  });
});
