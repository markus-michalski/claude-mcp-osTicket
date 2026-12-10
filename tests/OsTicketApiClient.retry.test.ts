import { afterEach, describe, expect, it, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import { OsTicketApiClient } from '../src/infrastructure/http/OsTicketApiClient.js';
import { WriteOutcomeUnknownError } from '../src/infrastructure/errors/WriteOutcomeUnknownError.js';
import type { Logger } from '../src/infrastructure/logging/Logger.js';
import { formatError } from '../src/utils/formatError.js';

// Short timeout so the timeout cases don't take 10 seconds each.
vi.mock('../src/constants.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/constants.js')>()),
  API_TIMEOUT_MS: 100,
}));

const warn = vi.fn();
const loggerStub = { debug() {}, info() {}, warn, error() {} } as unknown as Logger;

const ticket = { name: 'A', email: 'a@example.com', subject: 'S', message: 'M' };

let server: http.Server | undefined;

/** Start a server that counts requests and answers them with `handler`. */
async function startServer(handler: http.RequestListener) {
  const requests: string[] = [];
  server = http.createServer((req, res) => {
    requests.push(req.method ?? '');
    handler(req, res);
  });
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', () => resolve()));
  const port = (server.address() as AddressInfo).port;
  const client = new OsTicketApiClient(`http://127.0.0.1:${port}`, 'test-key', true, loggerStub);
  return { client, requests };
}

const neverAnswer: http.RequestListener = () => {};
const resetConnection: http.RequestListener = (req) => req.socket.destroy();
const answerStatus = (status: number): http.RequestListener => (_req, res) => {
  res.writeHead(status);
  res.end();
};

async function stopServer() {
  if (!server) return;
  const closing = server;
  server = undefined;
  closing.closeAllConnections();
  await new Promise<void>((resolve) => closing.close(() => resolve()));
}

afterEach(async () => {
  await stopServer();
  warn.mockClear();
});

describe('retries on write requests', () => {
  it('sends a timed-out POST exactly once', async () => {
    const { client, requests } = await startServer(neverAnswer);

    await expect(client.createTicket(ticket)).rejects.toBeInstanceOf(WriteOutcomeUnknownError);
    expect(requests).toEqual(['POST']);
  });

  it.each([502, 503, 504])('sends a PATCH answered with %i exactly once', async (status) => {
    const { client, requests } = await startServer(answerStatus(status));

    await expect(client.updateTicket('123', { note: 'n' })).rejects.toBeInstanceOf(WriteOutcomeUnknownError);
    expect(requests).toEqual(['PATCH']);
  });

  it('sends a DELETE whose connection drops exactly once', async () => {
    const { client, requests } = await startServer(resetConnection);

    await expect(client.deleteTicket('123')).rejects.toBeInstanceOf(WriteOutcomeUnknownError);
    expect(requests).toEqual(['DELETE']);
  });

  it('passes a definite rejection through unchanged', async () => {
    const { client, requests } = await startServer(answerStatus(403));

    await expect(client.createTicket(ticket)).rejects.toMatchObject({ statusCode: 403 });
    expect(requests).toEqual(['POST']);
  });

  it('still retries a POST when the connection is refused', async () => {
    const { client } = await startServer(neverAnswer);
    await stopServer(); // nothing listens on the port any more

    const error = await client.createTicket(ticket).catch((e: unknown) => e);

    expect(error).not.toBeInstanceOf(WriteOutcomeUnknownError);
    expect(String(error)).toContain('ECONNREFUSED');
    expect(warn).toHaveBeenCalledTimes(2);
  });
});

describe('retries on read requests', () => {
  it('sends a GET answered with 503 three times', async () => {
    const { client, requests } = await startServer(answerStatus(503));

    await expect(client.getTicket('123')).rejects.toMatchObject({ statusCode: 503 });
    expect(requests).toEqual(['GET', 'GET', 'GET']);
  });

  it('sends a timed-out GET three times', async () => {
    const { client, requests } = await startServer(neverAnswer);

    await expect(client.getTicket('123')).rejects.toThrow('timeout');
    expect(requests).toEqual(['GET', 'GET', 'GET']);
  });
});

describe('formatError for an unconfirmed write', () => {
  it('says the operation may have succeeded, without internal details', () => {
    const error = new WriteOutcomeUnknownError(new Error('Request timeout after 10 seconds at 10.0.0.1'));

    const text = formatError(error, 'Failed to create ticket');

    expect(text).toContain('may have succeeded');
    expect(text).toContain('before repeating');
    expect(text).not.toContain('10.0.0.1');
  });
});
