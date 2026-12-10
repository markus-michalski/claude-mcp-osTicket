import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { after, afterEach, before, describe, it } from 'node:test';
import { Configuration } from '../src/config/Configuration.js';

const KEYS = ['OSTICKET_API_URL', 'OSTICKET_API_KEY', 'OSTICKET_ATTACHMENT_DIR'];

describe('Configuration', () => {
  let home: string;
  let project: string;
  const previousCwd = process.cwd();
  const previousEnv = { ...process.env };

  before(async () => {
    home = await mkdtemp(join(tmpdir(), 'osticket-home-'));
    project = await mkdtemp(join(tmpdir(), 'osticket-cwd-'));
    await writeFile(
      join(project, '.env'),
      'OSTICKET_API_URL=https://cwd.example.com\nOSTICKET_API_KEY=cwd-key\n'
    );
    process.chdir(project);
    process.env.HOME = home;
    process.env.USERPROFILE = home;
  });

  afterEach(() => {
    for (const key of KEYS) delete process.env[key];
  });

  after(async () => {
    process.chdir(previousCwd);
    process.env = previousEnv;
    await rm(home, { recursive: true, force: true });
    await rm(project, { recursive: true, force: true });
  });

  it('does not read .env from the working directory', () => {
    for (const key of KEYS) delete process.env[key];

    assert.throws(() => new Configuration(), /Missing required environment variable: OSTICKET_API_URL/);
  });

  it('reads the .env of the deployment directory', async () => {
    for (const key of KEYS) delete process.env[key];
    const dir = join(home, '.claude', 'mcp-servers', 'osticket');
    await mkdir(dir, { recursive: true });
    await writeFile(
      join(dir, '.env'),
      'OSTICKET_API_URL=https://deploy.example.com\nOSTICKET_API_KEY=deploy-key\nOSTICKET_ATTACHMENT_DIR=/srv/uploads\n'
    );

    const config = new Configuration();

    assert.equal(config.osTicketApiUrl, 'https://deploy.example.com');
    assert.equal(config.osTicketAttachmentDir, '/srv/uploads');
  });
});
