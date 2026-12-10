import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createClient, startServer } from './helpers.js';

it('sends the department filter under the "department" query key', async () => {
  const server = await startServer((_req, res) => res.end('[]'));
  try {
    const { client } = createClient(server.url);

    await client.searchTickets({ departmentId: 5, query: 'foo', status: 'open' });

    const query = new URL(server.requests[0].url, server.url).searchParams;
    assert.equal(query.get('department'), '5');
    assert.equal(query.has('departmentId'), false);
    assert.equal(query.get('query'), 'foo');
    assert.equal(query.get('status'), 'open');
  } finally {
    await server.stop();
  }
});
