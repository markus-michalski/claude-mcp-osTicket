import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'fs/promises';
import { homedir, tmpdir } from 'os';
import { dirname, join } from 'path';
import { after, before, describe, it } from 'node:test';
import { processAttachments } from '../src/utils/attachments.js';
import { AttachmentError } from '../src/infrastructure/errors/AttachmentError.js';

describe('processAttachments', () => {
  let root: string;
  let allowed: string;

  before(async () => {
    root = await mkdtemp(join(tmpdir(), 'osticket-att-'));
    allowed = join(root, 'allowed');
    await mkdir(join(allowed, 'sub'), { recursive: true });
    await mkdir(join(allowed, '.hidden'));
    await mkdir(join(root, 'allowed-sibling'));
    await writeFile(join(allowed, 'sub', 'report.txt'), 'report');
    await writeFile(join(allowed, '.env'), 'x');
    await writeFile(join(allowed, '.hidden', 'a.txt'), 'x');
    await writeFile(join(allowed, 'server.pem'), 'x');
    await writeFile(join(allowed, 'server.KEY'), 'x');
    await writeFile(join(root, 'outside.txt'), 'x');
    await writeFile(join(root, 'allowed-sibling', 'a.txt'), 'x');
    await symlink(join(root, 'outside.txt'), join(allowed, 'link.txt'));
    await symlink(join(allowed, '.env'), join(allowed, 'env.txt'));
    await symlink(allowed, join(root, 'alias'));
  });

  after(async () => {
    await rm(root, { recursive: true, force: true });
  });

  const rejects = (path: string, baseDir: string | undefined, message: RegExp) =>
    assert.rejects(processAttachments([{ path }], baseDir), (error: unknown) => {
      assert.ok(error instanceof AttachmentError);
      assert.match(error.message, message);
      return true;
    });

  it('reads a file inside the attachment directory', async () => {
    const { attachments } = await processAttachments([{ path: join(allowed, 'sub', 'report.txt') }], allowed);

    assert.deepEqual(attachments, [{ 'report.txt': 'data:text/plain;base64,cmVwb3J0' }]);
  });

  it('accepts an attachment directory that is itself a symlink', async () => {
    const { attachments } = await processAttachments([{ path: join(allowed, 'sub', 'report.txt') }], join(root, 'alias'));

    assert.equal(attachments.length, 1);
  });

  it('is disabled without an attachment directory', async () => {
    await rejects(join(allowed, 'sub', 'report.txt'), undefined, /OSTICKET_ATTACHMENT_DIR/);
  });

  it('requires the attachment directory to be absolute', async () => {
    await rejects(join(allowed, 'sub', 'report.txt'), '.', /absolute/);
  });

  it('refuses the filesystem root, the home directory and its parents', async () => {
    const file = join(allowed, 'sub', 'report.txt');

    for (const dir of ['/', homedir(), dirname(homedir())]) {
      await rejects(file, dir, /dedicated directory/);
    }
  });

  it('requires the attachment directory to be a directory', async () => {
    const file = join(allowed, 'sub', 'report.txt');

    await rejects(file, file, /not a directory/);
  });

  it('rejects files outside the directory', async () => {
    await rejects(join(root, 'outside.txt'), allowed, /outside/);
    await rejects(`${allowed}/../outside.txt`, allowed, /outside/);
    await rejects(join(root, 'allowed-sibling', 'a.txt'), allowed, /outside/);
  });

  it('rejects a symlink that points outside the directory', async () => {
    await rejects(join(allowed, 'link.txt'), allowed, /outside/);
  });

  it('rejects hidden files and key files', async () => {
    for (const name of ['.env', '.hidden/a.txt', 'env.txt', 'server.pem', 'server.KEY']) {
      await rejects(join(allowed, name), allowed, /not allowed/);
    }
  });

  it('reports a missing file', async () => {
    await rejects(join(allowed, 'nope.txt'), allowed, /not found/);
  });
});
