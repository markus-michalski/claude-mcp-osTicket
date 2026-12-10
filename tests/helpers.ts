import http from 'http';
import type { AddressInfo } from 'net';
import type { Logger } from '../src/infrastructure/logging/Logger.js';
import { OsTicketApiClient } from '../src/infrastructure/http/OsTicketApiClient.js';

export interface FakeOsTicket {
  url: string;
  requests: Array<{ method: string; url: string; remotePort: number | undefined }>;
  stop: () => Promise<void>;
}

/** Start a local server that records requests and answers them with `handler`. */
export async function startServer(handler: http.RequestListener): Promise<FakeOsTicket> {
  const requests: FakeOsTicket['requests'] = [];
  const server = http.createServer((req, res) => {
    requests.push({ method: req.method ?? '', url: req.url ?? '', remotePort: req.socket.remotePort });
    handler(req, res);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    stop: async () => {
      if (!server.listening) return;
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

/** Client with a short timeout; `warnings` collects what it logs. */
export function createClient(url: string) {
  const warnings: string[] = [];
  const logger = {
    debug() {},
    info() {},
    error() {},
    warn(message: string) {
      warnings.push(message);
    },
  } as unknown as Logger;

  return { client: new OsTicketApiClient(url, 'test-key', true, logger, 100), warnings };
}
