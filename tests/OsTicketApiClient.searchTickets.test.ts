import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import { OsTicketApiClient } from '../src/infrastructure/http/OsTicketApiClient.js';

// Minimal Logger stub - we don't assert on logging here.
const loggerStub = {
  debug() {},
  info() {},
  warn() {},
  error() {},
  child() {
    return loggerStub;
  },
} as unknown as import('../src/infrastructure/logging/Logger.js').Logger;

describe('OsTicketApiClient.searchTickets', () => {
  let server: http.Server;
  let port: number;
  let capturedUrl = '';

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      capturedUrl = req.url ?? '';
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('[]');
    });

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });

    port = (server.address() as AddressInfo).port;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('sends the department filter under the "department" query key (osTicket plugin expects "department")', async () => {
    const client = new OsTicketApiClient(
      'http://127.0.0.1:' + port,
      'test-key',
      true,
      loggerStub,
    );

    await client.searchTickets({ departmentId: 5, query: 'foo', status: 'open' });

    const query = new URLSearchParams(capturedUrl.split('?')[1] ?? '');

    // The plugin's search endpoint reads 'department' (id, name or path).
    expect(query.get('department')).toBe('5');
    // The old, ignored key must not be emitted.
    expect(query.has('departmentId')).toBe(false);

    // Other params still map through unchanged.
    expect(query.get('query')).toBe('foo');
    expect(query.get('status')).toBe('open');
  });
});
