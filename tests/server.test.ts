import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import { after, before, describe, it } from 'node:test';
import { pathToFileURL } from 'url';
import { createRequire } from 'module';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { startServer, type FakeOsTicket } from './helpers.js';

// Starts the real server over stdio against a fake osTicket. HOME and the
// working directory point to an empty folder, so no real .env is ever read.
describe('MCP server', () => {
  let osTicket: FakeOsTicket;
  let home: string;
  const client = new Client({ name: 'test', version: '1.0.0' });

  before(async () => {
    osTicket = await startServer((req, res) => {
      res.writeHead(req.method === 'DELETE' ? 504 : 200);
      res.end('[]');
    });
    home = await mkdtemp(join(tmpdir(), 'osticket-mcp-'));

    const tsx = pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href;
    await client.connect(new StdioClientTransport({
      command: process.execPath,
      args: ['--import', tsx, resolve('src/index.ts')],
      cwd: home,
      env: {
        HOME: home,
        USERPROFILE: home,
        OSTICKET_API_URL: osTicket.url,
        OSTICKET_API_KEY: 'test-key',
        ALLOW_HTTP: 'true',
      },
      stderr: 'ignore',
    }));
  });

  after(async () => {
    await client.close();
    await osTicket.stop();
    await rm(home, { recursive: true, force: true });
  });

  it('registers the 12 documented tools', async () => {
    const { tools } = await client.listTools();

    assert.deepEqual(tools.map((t) => t.name).sort(), [
      'osticket_create_subticket_link',
      'osticket_create_ticket',
      'osticket_delete_ticket',
      'osticket_download_attachment',
      'osticket_get_child_tickets',
      'osticket_get_parent_ticket',
      'osticket_get_stats',
      'osticket_get_ticket',
      'osticket_list_tickets',
      'osticket_search_tickets',
      'osticket_unlink_subticket',
      'osticket_update_ticket',
    ]);
  });

  it('passes the department filter on to osTicket', async () => {
    await client.callTool({ name: 'osticket_list_tickets', arguments: { departmentId: 5 } });

    assert.match(osTicket.requests.at(-1)!.url, /\/api\/tickets\/search\.json\?.*department=5/);
  });

  it('explains why an attachment was not accepted and sends nothing', async () => {
    const before = osTicket.requests.length;

    const result = await client.callTool({
      name: 'osticket_update_ticket',
      arguments: { number: '123', note: 'x', attachments: [{ path: resolve('package.json') }] },
    });

    assert.equal(result.isError, true);
    assert.match(JSON.stringify(result.content), /OSTICKET_ATTACHMENT_DIR/);
    assert.equal(osTicket.requests.length, before);
  });

  it('tells the caller that an unconfirmed write may have succeeded', async () => {
    const result = await client.callTool({ name: 'osticket_delete_ticket', arguments: { number: '123' } });

    assert.equal(result.isError, true);
    assert.match(JSON.stringify(result.content), /may have succeeded/);
  });
});
