import { open, realpath, stat, writeFile } from 'fs/promises';
import { constants } from 'fs';
import { basename, extname, isAbsolute, join, relative, sep } from 'path';
import { randomBytes } from 'crypto';
import { homedir, tmpdir } from 'os';
import {
  MAX_ATTACHMENT_SIZE_BYTES,
  MAX_TOTAL_ATTACHMENT_SIZE_BYTES,
  MAX_ATTACHMENTS
} from '../constants.js';
import { AttachmentError } from '../infrastructure/errors/AttachmentError.js';

/** Processed attachment ready for osTicket API */
export interface ProcessedAttachment {
  filename: string;
  dataUri: string;
  sizeBytes: number;
}

/** osTicket API attachment format: [{filename: "data:mime;base64,..."}] */
export type OsTicketAttachment = Record<string, string>;

/** MIME type mapping for common file extensions */
const MIME_TYPES: Record<string, string> = {
  // Images
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',

  // Documents
  '.pdf': 'application/pdf',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.odt': 'application/vnd.oasis.opendocument.text',
  '.ods': 'application/vnd.oasis.opendocument.spreadsheet',

  // Text
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.csv': 'text/csv',
  '.json': 'application/json',
  '.xml': 'application/xml',
  '.html': 'text/html',
  '.htm': 'text/html',
  '.yaml': 'text/yaml',
  '.yml': 'text/yaml',
  '.log': 'text/plain',

  // Archives
  '.zip': 'application/zip',
  '.gz': 'application/gzip',
  '.tar': 'application/x-tar',
  '.7z': 'application/x-7z-compressed',
  '.rar': 'application/vnd.rar',
};

const DEFAULT_MIME_TYPE = 'application/octet-stream';

const BLOCKED_EXTENSIONS = new Set(['.pem', '.key']);

/**
 * Get MIME type from file extension
 */
function getMimeType(filename: string): string {
  const ext = extname(filename).toLowerCase();
  return MIME_TYPES[ext] || DEFAULT_MIME_TYPE;
}

async function resolveBaseDir(baseDir: string | undefined): Promise<string> {
  if (!baseDir) {
    throw new AttachmentError(
      'Attachments are disabled. Set OSTICKET_ATTACHMENT_DIR to the directory files may be attached from.'
    );
  }
  if (!isAbsolute(baseDir)) {
    throw new AttachmentError('OSTICKET_ATTACHMENT_DIR must be an absolute path.');
  }
  let resolved: string;
  try {
    resolved = await realpath(baseDir);
  } catch {
    throw new AttachmentError(`OSTICKET_ATTACHMENT_DIR does not exist: ${baseDir}`);
  }

  if (!(await stat(resolved)).isDirectory()) {
    throw new AttachmentError(`OSTICKET_ATTACHMENT_DIR is not a directory: ${baseDir}`);
  }

  const home = await realpath(homedir()).catch(() => homedir());
  if (isWithin(resolved, home)) {
    throw new AttachmentError(
      'OSTICKET_ATTACHMENT_DIR must be a dedicated directory, not the home directory or one of its parents.'
    );
  }

  return resolved;
}

/** True if `target` is `dir` itself or lies below it. */
function isWithin(dir: string, target: string): boolean {
  const path = relative(dir, target);
  return path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

/** Resolve symlinks first, so that the checks apply to the file that is actually read. */
async function resolveAllowedPath(filePath: string, baseDir: string): Promise<string> {
  let resolved: string;
  try {
    resolved = await realpath(filePath);
  } catch {
    throw new AttachmentError(`File not found: ${filePath}`);
  }

  if (!isWithin(baseDir, resolved)) {
    throw new AttachmentError(`File is outside OSTICKET_ATTACHMENT_DIR: ${filePath}`);
  }
  const inside = relative(baseDir, resolved);

  const hidden = inside.split(sep).some(part => part.startsWith('.'));
  if (hidden || BLOCKED_EXTENSIONS.has(extname(resolved).toLowerCase())) {
    throw new AttachmentError(`Hidden files and key files are not allowed as attachments: ${filePath}`);
  }

  return resolved;
}

/**
 * Read a file from the attachment directory and prepare it as an attachment
 *
 * @param baseDir Resolved attachment directory
 * @throws AttachmentError if the file is not allowed, doesn't exist or is too large
 */
async function readFileAsAttachment(filePath: string, baseDir: string): Promise<ProcessedAttachment> {
  const resolved = await resolveAllowedPath(filePath, baseDir);
  // Size check and read use the same handle, so both see the same file.
  // O_NONBLOCK keeps open() from hanging on a named pipe.
  const handle = await open(resolved, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);

  try {
    const fileStat = await handle.stat();

    if (!fileStat.isFile()) {
      throw new AttachmentError(`Not a file: ${filePath}`);
    }

    if (fileStat.size > MAX_ATTACHMENT_SIZE_BYTES) {
      const sizeMB = (fileStat.size / (1024 * 1024)).toFixed(1);
      const limitMB = (MAX_ATTACHMENT_SIZE_BYTES / (1024 * 1024)).toFixed(0);
      throw new AttachmentError(`File too large: ${basename(filePath)} is ${sizeMB} MB (max ${limitMB} MB)`);
    }

    if (fileStat.size === 0) {
      throw new AttachmentError(`File is empty: ${filePath}`);
    }

    const content = await handle.readFile();
    const filename = basename(filePath);
    const mimeType = getMimeType(filename);
    const base64 = content.toString('base64');

    return {
      filename,
      dataUri: `data:${mimeType};base64,${base64}`,
      sizeBytes: fileStat.size,
    };
  } finally {
    await handle.close();
  }
}

/**
 * Process multiple file paths into osTicket attachment format
 *
 * @param baseDir Directory files may be attached from; attachments are disabled without it
 * @throws AttachmentError if too many files, total size exceeded, or any file is not accepted
 */
export async function processAttachments(
  filePaths: Array<{ path: string }>,
  baseDir: string | undefined
): Promise<{ attachments: OsTicketAttachment[]; summary: string }> {
  if (filePaths.length > MAX_ATTACHMENTS) {
    throw new AttachmentError(`Too many attachments: ${filePaths.length} (max ${MAX_ATTACHMENTS})`);
  }

  const allowedDir = await resolveBaseDir(baseDir);
  const processed: ProcessedAttachment[] = [];
  let totalSize = 0;

  for (const { path: filePath } of filePaths) {
    const attachment = await readFileAsAttachment(filePath, allowedDir);
    totalSize += attachment.sizeBytes;

    if (totalSize > MAX_TOTAL_ATTACHMENT_SIZE_BYTES) {
      const totalMB = (totalSize / (1024 * 1024)).toFixed(1);
      const limitMB = (MAX_TOTAL_ATTACHMENT_SIZE_BYTES / (1024 * 1024)).toFixed(0);
      throw new AttachmentError(`Total attachment size ${totalMB} MB exceeds limit of ${limitMB} MB`);
    }

    processed.push(attachment);
  }

  // Format for osTicket API: [{filename: "data:mime;base64,..."}]
  const attachments: OsTicketAttachment[] = processed.map(a => ({
    [a.filename]: a.dataUri
  }));

  const filenames = processed.map(a => a.filename);
  const totalMB = (totalSize / (1024 * 1024)).toFixed(2);
  const summary = `${processed.length} file(s) attached: ${filenames.join(', ')} (${totalMB} MB total)`;

  return { attachments, summary };
}

/**
 * Save base64-encoded attachment content to a temporary file
 *
 * @param filename Original filename from the API response
 * @param base64Content Base64-encoded file content
 * @returns Absolute path to the saved file in os.tmpdir()
 */
export async function saveAttachmentToTmp(filename: string, base64Content: string): Promise<string> {
  // Sanitize filename: only allow safe characters
  const sanitized = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
  // Add unique prefix to avoid collisions
  const prefix = randomBytes(4).toString('hex');
  const safeName = `${prefix}_${sanitized}`;
  const filePath = join(tmpdir(), safeName);

  const buffer = Buffer.from(base64Content, 'base64');
  await writeFile(filePath, buffer);

  return filePath;
}
