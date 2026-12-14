import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { OsTicketApiError } from '../src/infrastructure/errors/OsTicketApiError.js';
import { formatError } from '../src/utils/formatError.js';
import { createClient, startServer } from './helpers.js';

// Error answers of osticket-api-endpoints 3.x
describe('error mapping (osticket-api-endpoints 3.x)', () => {
  it('says that the Subticket Manager plugin is missing when osTicket answers 500 with its message', () => {
    const error = new OsTicketApiError(500, 'osTicket API error: Subticket plugin not available or not active');

    const text = formatError(error, 'Failed to get parent ticket');

    assert.match(text, /Subticket Manager plugin/);
    assert.match(text, /not installed or not active/);
  });

  it('passes on the message of any other 500', () => {
    const error = new OsTicketApiError(500, 'osTicket API error: Internal server error');

    assert.equal(
      formatError(error, 'Failed to get ticket'),
      'Error: Failed to get ticket - osTicket API error: Internal server error',
    );
  });

  it('no longer reads 501 as a missing Subticket Manager plugin', () => {
    const error = new OsTicketApiError(501, 'osTicket API error: HTTP 501');

    assert.doesNotMatch(formatError(error, 'Failed'), /Subticket/);
  });

  it('reports 403 as a missing permission of the API key', () => {
    const error = new OsTicketApiError(403, 'osTicket API error: API key not authorized to create tickets');

    assert.match(formatError(error, 'Failed to create ticket'), /Permission denied/);
  });

  it('reads the message of a JSON error body', async () => {
    const server = await startServer((_req, res) => {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end('{"error":true,"message":"API key not authorized"}');
    });
    try {
      const { client } = createClient(server.url);

      await assert.rejects(client.getTicket('123'), (error: unknown) => {
        assert.ok(error instanceof OsTicketApiError);
        assert.equal(error.statusCode, 403);
        assert.equal(error.message, 'osTicket API error: API key not authorized');
        return true;
      });
    } finally {
      await server.stop();
    }
  });

  it('reads the message of an XML error body', async () => {
    const server = await startServer((_req, res) => {
      res.writeHead(500, { 'Content-Type': 'application/xml' });
      res.end('<?xml version="1.0"?>\n<response><error>true</error>'
        + '<message>Subticket plugin not available or not active</message></response>');
    });
    try {
      const { client } = createClient(server.url);

      await assert.rejects(client.getParentTicket('123'), (error: unknown) => {
        assert.ok(error instanceof OsTicketApiError);
        assert.equal(error.statusCode, 500);
        assert.equal(error.message, 'osTicket API error: Subticket plugin not available or not active');
        return true;
      });
    } finally {
      await server.stop();
    }
  });

  it('reports the Subticket Manager hint for a real 500 answer of the plugin', async () => {
    const server = await startServer((_req, res) => {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end('{"error":true,"message":"Subticket plugin not available or not active"}');
    });
    try {
      const { client } = createClient(server.url);
      const error = await client.getParentTicket('123').then(() => null, (e: unknown) => e);

      assert.match(formatError(error, 'Failed to get parent ticket'), /Subticket Manager plugin is not installed or not active/);
    } finally {
      await server.stop();
    }
  });

  it('does not take a quoted plugin message in an HTML error page for a missing plugin', () => {
    const error = new OsTicketApiError(500, 'osTicket API error: <html>Fatal: Subticket plugin not available</html>');

    assert.doesNotMatch(formatError(error, 'Failed'), /Subticket Manager plugin is not installed/);
  });

  it('tells that the API Endpoints plugin 3.0.0 is needed when osTicket does not know the URL', () => {
    const error = new OsTicketApiError(400, 'osTicket API error: URL not supported');

    assert.match(formatError(error, 'Failed to get ticket'), /API Endpoints plugin 3\.0\.0 or later/);
  });

  it('answers a huge body that only looks like XML without hanging', async () => {
    const server = await startServer((_req, res) => {
      res.writeHead(500, { 'Content-Type': 'application/xml' });
      res.end('<response><message>'.repeat(10_000));
    });
    try {
      const { client } = createClient(server.url);
      const started = Date.now();

      await assert.rejects(client.getTicket('123'), OsTicketApiError);
      assert.ok(Date.now() - started < 2000, 'error body parsing took too long');
    } finally {
      await server.stop();
    }
  });

  it('falls back to the raw body when an XML body has no message', async () => {
    const server = await startServer((_req, res) => {
      res.writeHead(500, { 'Content-Type': 'application/xml' });
      res.end('<response><error>true</error></response>');
    });
    try {
      const { client } = createClient(server.url);

      await assert.rejects(client.getTicket('123'), /osTicket API error: <response><error>true<\/error><\/response>$/);
    } finally {
      await server.stop();
    }
  });

  it('decodes apostrophes and numeric character references', async () => {
    const server = await startServer((_req, res) => {
      res.writeHead(400, { 'Content-Type': 'application/xml' });
      res.end('<response><error>true</error><message>Can&apos;t set &#8364; &#x41;</message></response>');
    });
    try {
      const { client } = createClient(server.url);

      await assert.rejects(client.getTicket('123'), /osTicket API error: Can't set \u20AC A$/);
    } finally {
      await server.stop();
    }
  });

  it('shortens a very long XML message', async () => {
    const server = await startServer((_req, res) => {
      res.writeHead(400, { 'Content-Type': 'application/xml' });
      res.end(`<response><error>true</error><message>${'x'.repeat(2000)}</message></response>`);
    });
    try {
      const { client } = createClient(server.url);

      await assert.rejects(client.getTicket('123'), (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.equal(error.message, `osTicket API error: ${'x'.repeat(500)}`);
        return true;
      });
    } finally {
      await server.stop();
    }
  });

  it('decodes XML entities in the message', async () => {
    const server = await startServer((_req, res) => {
      res.writeHead(400, { 'Content-Type': 'application/xml' });
      res.end('<response><error>true</error><message>Value &lt;x&gt; &amp; &quot;y&quot; is invalid</message></response>');
    });
    try {
      const { client } = createClient(server.url);

      await assert.rejects(client.getTicket('123'), /osTicket API error: Value <x> & "y" is invalid$/);
    } finally {
      await server.stop();
    }
  });
});
