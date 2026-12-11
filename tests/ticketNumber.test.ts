import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { TicketNumberSchema, UpdateTicketInputSchema } from '../src/schemas/index.js';
import { createClient, startServer } from './helpers.js';

const invalid = ['', 'CH-0001', '12/34', '../1', '12?x=1', 'A'.repeat(21)];

describe('ticket numbers', () => {
  it('accepts numeric and prefixed numbers', () => {
    for (const number of ['680284', 'CH00072458', 'ch00072458']) {
      assert.equal(TicketNumberSchema.safeParse(number).success, true, number);
    }
  });

  it('rejects anything that is not 1-20 letters and digits', () => {
    for (const number of invalid) {
      assert.equal(TicketNumberSchema.safeParse(number).success, false, number);
    }
  });

  it('accepts a prefixed parent ticket number on update', () => {
    const result = UpdateTicketInputSchema.safeParse({
      number: 'CH00072458',
      parentTicketNumber: 'CH00072457',
    });

    assert.equal(result.success, true);
  });

  it('puts a prefixed number into the request path', async () => {
    const server = await startServer((_req, res) => res.end('{}'));
    try {
      const { client } = createClient(server.url);

      await client.deleteTicket('CH00072458');

      assert.match(server.requests[0].url, /CH00072458/);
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
