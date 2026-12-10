import assert from 'node:assert/strict';
import type { RequestListener } from 'http';
import { afterEach, describe, it, mock } from 'node:test';
import { OsTicketApiError } from '../src/infrastructure/errors/OsTicketApiError.js';
import { WriteOutcomeUnknownError } from '../src/infrastructure/errors/WriteOutcomeUnknownError.js';
import { formatError } from '../src/utils/formatError.js';
import { createClient, startServer, type FakeOsTicket } from './helpers.js';

const ticket = { name: 'A', email: 'a@example.com', subject: 'S', message: 'M' };

const neverAnswer: RequestListener = () => {};
const hangUp: RequestListener = (req) => req.socket.destroy();
const reset: RequestListener = (req) => req.socket.resetAndDestroy();
const truncate: RequestListener = (_req, res) => {
  res.writeHead(200, { 'Content-Length': '100' });
  res.write('{"a":', () => setTimeout(() => res.socket?.destroy(), 20));
};
const answer = (status: number, body = ''): RequestListener => (_req, res) => {
  res.writeHead(status);
  res.end(body);
};

let server: FakeOsTicket | undefined;

async function setup(handler: RequestListener) {
  server = await startServer(handler);
  return { server, ...createClient(server.url) };
}

const methods = () => server!.requests.map((r) => r.method);

afterEach(async () => {
  await server?.stop();
  server = undefined;
});

describe('retries on write requests', () => {
  it('sends a timed-out POST exactly once and logs it', async () => {
    const { client, warnings } = await setup(neverAnswer);

    await assert.rejects(client.createTicket(ticket), WriteOutcomeUnknownError);
    assert.deepEqual(methods(), ['POST']);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /POST \/api\/wildcard\/tickets\.json .*outcome unknown.*timeout/);
  });

  for (const status of [502, 503, 504]) {
    it(`sends a PATCH answered with ${status} exactly once`, async () => {
      const { client } = await setup(answer(status));

      await assert.rejects(client.updateTicket('123', { note: 'n' }), WriteOutcomeUnknownError);
      assert.deepEqual(methods(), ['PATCH']);
    });
  }

  for (const [name, handler] of [['hangs up', hangUp], ['is reset', reset]] as const) {
    it(`sends a DELETE whose connection ${name} exactly once`, async () => {
      const { client } = await setup(handler);

      await assert.rejects(client.deleteTicket('123'), WriteOutcomeUnknownError);
      assert.deepEqual(methods(), ['DELETE']);
    });
  }

  it('reports a response cut off midway as unknown', { timeout: 3000 }, async () => {
    const { client } = await setup(truncate);

    await assert.rejects(client.createTicket(ticket), WriteOutcomeUnknownError);
    assert.deepEqual(methods(), ['POST']);
  });

  for (const code of ['EPIPE', 'ETIMEDOUT']) {
    it(`treats ${code} as unknown`, async () => {
      const { client } = createClient('http://127.0.0.1:1');
      const internals = client as unknown as { executeRequest: () => Promise<unknown> };
      const send = mock.method(internals, 'executeRequest', async () => {
        throw new Error(`Request failed: write ${code}`);
      });

      await assert.rejects(client.createTicket(ticket), WriteOutcomeUnknownError);
      assert.equal(send.mock.callCount(), 1);
    });
  }

  // The response body is part of the error message; it must not steer retries.
  for (const [status, text] of [[500, 'SMTP connect ECONNREFUSED'], [400, 'Invalid field: timeout']] as const) {
    it(`passes a ${status} saying "${text}" through after one attempt`, async () => {
      const { client } = await setup(answer(status, JSON.stringify({ message: text })));

      await assert.rejects(client.createTicket(ticket), (error) => {
        assert.ok(error instanceof OsTicketApiError);
        assert.equal(error.statusCode, status);
        return true;
      });
      assert.deepEqual(methods(), ['POST']);
    });
  }

  it('does not reuse a kept-alive connection for a write', async () => {
    const { client, server } = await setup(answer(200, '{}'));

    await client.getTicket('123');
    await client.deleteTicket('123');

    assert.notEqual(server.requests[0].remotePort, server.requests[1].remotePort);
  });

  it('still retries a POST when the connection is refused', async () => {
    const { client, server, warnings } = await setup(neverAnswer);
    await server.stop(); // nothing listens on the port any more

    await assert.rejects(client.createTicket(ticket), (error) => {
      assert.ok(!(error instanceof WriteOutcomeUnknownError));
      assert.match(String(error), /ECONNREFUSED/);
      return true;
    });
    assert.equal(warnings.length, 2);
  });
});

describe('retries on read requests', () => {
  for (const [name, handler] of [
    ['answered with 503', answer(503)],
    ['that times out', neverAnswer],
    ['whose connection is reset', reset],
    ['whose response is cut off', truncate],
  ] as const) {
    it(`sends a GET ${name} three times`, { timeout: 5000 }, async () => {
      const { client } = await setup(handler);

      await assert.rejects(client.getTicket('123'));
      assert.deepEqual(methods(), ['GET', 'GET', 'GET']);
    });
  }

  it('does not retry a GET whose response is too large', { timeout: 5000 }, async () => {
    const { client } = await setup(answer(200, 'x'.repeat(11 * 1024 * 1024)));

    await assert.rejects(client.getTicket('123'), /Response too large/);
    assert.deepEqual(methods(), ['GET']);
  });

  it('does not retry a GET after a hang up', async () => {
    const { client } = await setup(hangUp);

    await assert.rejects(client.getTicket('123'), /socket hang up/);
    assert.deepEqual(methods(), ['GET']);
  });

  it('does not retry a GET because the response body says "timeout"', async () => {
    const { client } = await setup(answer(400, JSON.stringify({ message: 'timeout' })));

    await assert.rejects(client.getTicket('123'), OsTicketApiError);
    assert.deepEqual(methods(), ['GET']);
  });
});

describe('formatError for an unconfirmed write', () => {
  it('says the operation may have succeeded, without internal details', () => {
    const error = new WriteOutcomeUnknownError(new Error('Request timeout after 10 seconds at 10.0.0.1'));

    const text = formatError(error, 'Failed to create ticket');

    assert.match(text, /may have succeeded/);
    assert.match(text, /before repeating/);
    assert.doesNotMatch(text, /10\.0\.0\.1/);
  });
});
