import https from 'https';
import http from 'http';
import type {
  GetParentResponse,
  GetChildrenResponse,
  CreateLinkResponse,
  UnlinkResponse
} from './types/SubticketTypes.js';
import type {
  TicketDetailResponse,
  TicketSummary,
  TicketStatsResponse,
  UpdateTicketResponse,
  DeleteTicketResponse,
  AttachmentDownloadResponse
} from './types/ApiResponseTypes.js';
import { OsTicketApiError } from '../errors/OsTicketApiError.js';
import { WriteOutcomeUnknownError } from '../errors/WriteOutcomeUnknownError.js';
import { API_TIMEOUT_MS } from '../../constants.js';
import type { Logger } from '../logging/Logger.js';

// Maximum response size to prevent OOM from malicious/broken backends
const MAX_RESPONSE_SIZE = 10 * 1024 * 1024; // 10 MB

// Retry configuration for transient errors
const MAX_RETRIES = 2;
const RETRY_BASE_DELAY_MS = 500;
const RETRYABLE_STATUS_CODES = new Set([502, 503, 504]);

/** HTTP request options (typed instead of any) */
interface HttpRequestOptions {
  method: string;
  hostname: string;
  port?: string;
  path: string;
  headers: Record<string, string>;
  rejectUnauthorized: boolean;
  agent?: false;
}

/** Ticket status entry from API */
interface TicketStatus {
  id: number;
  name: string;
  state: string;
}

/**
 * osTicket API Client
 * Handles HTTP communication with osTicket REST API.
 * Ticket endpoints are the /api/tickets/... routes of the API Endpoints
 * plugin 3.0.0 or later; ticket creation uses the wildcard endpoint.
 */
export class OsTicketApiClient {
  private readonly apiUrl: string;
  private readonly apiKey: string;
  private readonly rejectUnauthorized: boolean;
  private readonly logger: Logger;
  private readonly timeoutMs: number;
  private statusCache: TicketStatus[] | null = null;
  private statusCacheExpiry: number = 0;
  private static readonly STATUS_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

  constructor(
    apiUrl: string,
    apiKey: string,
    rejectUnauthorized: boolean,
    logger: Logger,
    timeoutMs: number = API_TIMEOUT_MS
  ) {
    this.apiUrl = apiUrl;
    this.apiKey = apiKey;
    this.rejectUnauthorized = rejectUnauthorized;
    this.logger = logger;
    this.timeoutMs = timeoutMs;

    if (!rejectUnauthorized) {
      this.logger.warn('SSL certificate verification disabled - INSECURE configuration');
    }
  }

  /**
   * Defense-in-depth: validate and encode a ticket number for safe URL inclusion
   */
  private safeTicketNumber(number: string, context: string): string {
    if (!/^[A-Za-z0-9]+$/.test(number) || number.length > 20) {
      throw new Error(`Invalid ticket number in ${context}: must be 1-20 alphanumeric characters`);
    }
    return encodeURIComponent(number);
  }

  /**
   * Create a new ticket via API
   * Uses wildcard endpoint to support API keys with 0.0.0.0 IP address
   */
  async createTicket(params: {
    name: string;
    email: string;
    subject: string;
    message: string;
    format?: 'markdown' | 'html' | 'text';
    topicId?: number;
    alert?: boolean;
    autorespond?: boolean;
    attachments?: Array<Record<string, string>>;
  }): Promise<string> {
    const url = new URL('/api/wildcard/tickets.json', this.apiUrl);

    const body: Record<string, unknown> = {
      name: params.name,
      email: params.email,
      subject: params.subject,
      message: params.message,
      alert: params.alert ?? false,
      autorespond: params.autorespond ?? false,
    };

    if (params.format) {
      body.format = params.format;
    }

    if (params.topicId) {
      body.topicId = params.topicId;
    }

    if (params.attachments && params.attachments.length > 0) {
      body.attachments = params.attachments;
    }

    const response = await this.makeRequest('POST', url.toString(), body);

    // osTicket wildcard API can return ticket number in different formats
    if (typeof response === 'number') {
      return String(response);
    }

    if (typeof response === 'string') {
      return response.trim();
    }

    if (typeof response === 'object' && response !== null) {
      const obj = response as Record<string, unknown>;
      if ('ticketNumber' in obj) {
        return String(obj.ticketNumber);
      }
      if ('number' in obj) {
        return String(obj.number);
      }
    }

    // Don't leak response content - only log type and length
    throw new Error(`Failed to extract ticket number from API response (type: ${typeof response}, length: ${JSON.stringify(response).length})`);
  }

  /**
   * Get ticket details by number
   */
  async getTicket(number: string): Promise<TicketDetailResponse> {
    const safe = this.safeTicketNumber(number, 'getTicket');
    const url = new URL(`/api/tickets/${safe}.json`, this.apiUrl);
    return await this.makeRequest('GET', url.toString()) as TicketDetailResponse;
  }

  /**
   * Search tickets
   */
  async searchTickets(params: {
    query?: string;
    status?: string;
    departmentId?: string | number;
    limit?: number;
    offset?: number;
  }): Promise<TicketSummary[]> {
    const url = new URL('/api/tickets/search.json', this.apiUrl);

    if (params.query) url.searchParams.append('query', params.query);
    if (params.status) url.searchParams.append('status', params.status);
    // The osTicket API Endpoints plugin's search endpoint reads the
    // 'department' parameter (accepts numeric ID, name or path), not
    // 'departmentId'. Emitting the wrong key silently drops the filter.
    if (params.departmentId) url.searchParams.append('department', String(params.departmentId));
    if (params.limit) url.searchParams.append('limit', String(params.limit));
    if (params.offset) url.searchParams.append('offset', String(params.offset));

    return await this.makeRequest('GET', url.toString()) as TicketSummary[];
  }

  /**
   * Get ticket statistics
   */
  async getTicketStats(): Promise<TicketStatsResponse> {
    const url = new URL('/api/tickets/stats.json', this.apiUrl);
    return await this.makeRequest('GET', url.toString()) as TicketStatsResponse;
  }

  /**
   * Get all ticket statuses
   */
  async getTicketStatuses(): Promise<TicketStatus[]> {
    const url = new URL('/api/tickets/statuses.json', this.apiUrl);
    return await this.makeRequest('GET', url.toString()) as TicketStatus[];
  }

  /**
   * Load ticket statuses from API and cache them with TTL
   */
  private async loadStatusesIfNeeded(): Promise<void> {
    if (this.statusCache !== null && Date.now() < this.statusCacheExpiry) {
      return;
    }

    try {
      this.statusCache = await this.getTicketStatuses();
      this.statusCacheExpiry = Date.now() + OsTicketApiClient.STATUS_CACHE_TTL_MS;
    } catch (error) {
      // Keep stale cache on refresh failure, only set empty on first load
      if (this.statusCache === null) {
        this.statusCache = [];
      }
      this.logger.warn(`Failed to load ticket statuses from API: ${error}`);
    }
  }

  /**
   * Resolve status name to ID
   */
  private async resolveStatusId(statusId: string | number): Promise<number> {
    if (typeof statusId === 'number') {
      return statusId;
    }

    const parsed = parseInt(statusId, 10);
    if (!isNaN(parsed)) {
      return parsed;
    }

    await this.loadStatusesIfNeeded();

    const normalized = statusId.toLowerCase().trim();
    const status = this.statusCache?.find(s => s.name.toLowerCase() === normalized);

    if (status) {
      return status.id;
    }

    const availableNames = this.statusCache?.map(s => s.name).join(', ') || 'none';
    throw new Error(`Invalid status: "${statusId}". Available statuses: ${availableNames}`);
  }

  /**
   * Resolve a string|number entity reference to a numeric ID.
   * Name lookup is not yet supported for these entities.
   */
  private resolveNumericId(value: string | number, entityName: string): number {
    if (typeof value === 'number') return value;
    const parsed = parseInt(value, 10);
    if (!isNaN(parsed)) return parsed;
    throw new Error(
      `${entityName} name lookup not yet supported. Please use ${entityName} ID (numeric). Received: "${value}"`
    );
  }

  /**
   * Update ticket
   */
  async updateTicket(number: string, updates: {
    departmentId?: string | number;
    statusId?: string | number;
    priorityId?: string | number;
    topicId?: string | number;
    staffId?: string | number;
    slaId?: string | number;
    dueDate?: string | null;
    parentTicketNumber?: string;
    note?: string;
    noteTitle?: string;
    noteFormat?: string;
    attachments?: Array<Record<string, string>>;
  }): Promise<UpdateTicketResponse> {
    const resolvedUpdates: Record<string, unknown> = {};

    if (updates.statusId !== undefined) {
      resolvedUpdates.statusId = await this.resolveStatusId(updates.statusId);
    }

    if (updates.departmentId !== undefined) {
      resolvedUpdates.departmentId = this.resolveNumericId(updates.departmentId, 'Department');
    }
    if (updates.staffId !== undefined) {
      resolvedUpdates.staffId = this.resolveNumericId(updates.staffId, 'Staff');
    }
    if (updates.topicId !== undefined) {
      resolvedUpdates.topicId = this.resolveNumericId(updates.topicId, 'Topic');
    }
    if (updates.slaId !== undefined) {
      resolvedUpdates.slaId = this.resolveNumericId(updates.slaId, 'SLA');
    }

    if (updates.priorityId !== undefined) resolvedUpdates.priorityId = updates.priorityId;
    if (updates.parentTicketNumber !== undefined) resolvedUpdates.parentTicketNumber = updates.parentTicketNumber;
    if (updates.note !== undefined) resolvedUpdates.note = updates.note;
    if (updates.noteTitle !== undefined) resolvedUpdates.noteTitle = updates.noteTitle;
    if (updates.noteFormat !== undefined) resolvedUpdates.noteFormat = updates.noteFormat;

    if (updates.dueDate !== undefined) resolvedUpdates.dueDate = updates.dueDate;
    if (updates.attachments && updates.attachments.length > 0) {
      resolvedUpdates.attachments = updates.attachments;
    }

    const safe = this.safeTicketNumber(number, 'updateTicket');
    const url = new URL(`/api/tickets/${safe}.json`, this.apiUrl);
    return await this.makeRequest('PATCH', url.toString(), resolvedUpdates) as UpdateTicketResponse;
  }

  /**
   * Delete ticket
   */
  async deleteTicket(number: string): Promise<DeleteTicketResponse> {
    const safe = this.safeTicketNumber(number, 'deleteTicket');
    const url = new URL(`/api/tickets/${safe}.json`, this.apiUrl);
    return await this.makeRequest('DELETE', url.toString()) as DeleteTicketResponse;
  }

  /**
   * Download attachment content by file ID
   * Returns base64-encoded content with file metadata
   */
  async downloadAttachment(fileId: number): Promise<AttachmentDownloadResponse> {
    if (!Number.isInteger(fileId) || fileId < 1) {
      throw new Error('Invalid file ID: must be a positive integer');
    }
    const url = new URL(`/api/tickets/attachments/${fileId}.json`, this.apiUrl);
    return await this.makeRequest('GET', url.toString()) as AttachmentDownloadResponse;
  }

  /**
   * Get parent ticket of a subticket
   */
  async getParentTicket(childNumber: string): Promise<GetParentResponse> {
    const safe = this.safeTicketNumber(childNumber, 'getParentTicket');
    const url = new URL(`/api/tickets/${safe}/parent.json`, this.apiUrl);
    return await this.makeRequest('GET', url.toString()) as GetParentResponse;
  }

  /**
   * Get list of child tickets (subtickets)
   */
  async getChildTickets(parentNumber: string): Promise<GetChildrenResponse> {
    const safe = this.safeTicketNumber(parentNumber, 'getChildTickets');
    const url = new URL(`/api/tickets/${safe}/subtickets.json`, this.apiUrl);
    return await this.makeRequest('GET', url.toString()) as GetChildrenResponse;
  }

  /**
   * Create subticket link
   */
  async createSubticketLink(parentNumber: string, childNumber: string | number): Promise<CreateLinkResponse> {
    const safe = this.safeTicketNumber(parentNumber, 'createSubticketLink');
    const url = new URL(`/api/tickets/${safe}/subtickets.json`, this.apiUrl);
    return await this.makeRequest('POST', url.toString(), { childId: childNumber }) as CreateLinkResponse;
  }

  /**
   * Unlink subticket
   */
  async unlinkSubticket(childNumber: string): Promise<UnlinkResponse> {
    const safe = this.safeTicketNumber(childNumber, 'unlinkSubticket');
    const url = new URL(`/api/tickets/${safe}/parent.json`, this.apiUrl);
    return await this.makeRequest('DELETE', url.toString()) as UnlinkResponse;
  }

  /**
   * Make HTTP request with retry logic for transient errors.
   * Writes are only repeated if the connection was refused, i.e. the request
   * never reached the server.
   */
  private async makeRequest(
    method: string,
    url: string,
    body?: Record<string, unknown>
  ): Promise<unknown> {
    let lastError: Error | undefined;

    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      try {
        return await this.executeRequest(method, url, body);
      } catch (error) {
        lastError = error instanceof Error ? error : new Error(String(error));

        // HTTP errors are judged by status code only: their message contains the
        // response body, which must not steer retries. Everything else is a
        // network error, identified by its message.
        const isHttpError = error instanceof OsTicketApiError;
        const isGatewayError = isHttpError && RETRYABLE_STATUS_CODES.has(error.statusCode);
        const { message } = lastError;
        const networkError = (marker: string) => !isHttpError && message.includes(marker);

        const mayHaveArrived = isGatewayError
          || ['ECONNRESET', 'EPIPE', 'ETIMEDOUT', 'socket hang up', 'timeout'].some(networkError);

        if (method !== 'GET' && mayHaveArrived) {
          this.logger.warn(`${method} ${new URL(url).pathname} not retried, outcome unknown: ${message}`);
          throw new WriteOutcomeUnknownError(lastError);
        }

        // A hang up or broken pipe is not retried.
        const isRetryable = isGatewayError || ['ECONNREFUSED', 'ECONNRESET', 'timeout'].some(networkError);

        if (!isRetryable || attempt === MAX_RETRIES) {
          throw lastError;
        }

        // Exponential backoff
        const delay = RETRY_BASE_DELAY_MS * Math.pow(2, attempt);
        this.logger.warn(`Request failed (attempt ${attempt + 1}/${MAX_RETRIES + 1}), retrying in ${delay}ms: ${lastError.message}`);
        await new Promise(resolve => setTimeout(resolve, delay));
      }
    }

    throw lastError;
  }

  /**
   * Execute a single HTTP request
   */
  private executeRequest(
    method: string,
    url: string,
    body?: Record<string, unknown>
  ): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const parsedUrl = new URL(url);
      const isHttps = parsedUrl.protocol === 'https:';

      const options: HttpRequestOptions = {
        method,
        hostname: parsedUrl.hostname,
        path: parsedUrl.pathname + parsedUrl.search,
        headers: {
          'X-API-Key': this.apiKey,
          'Content-Type': 'application/json',
        },
        rejectUnauthorized: this.rejectUnauthorized,
      };

      if (parsedUrl.port) {
        options.port = parsedUrl.port;
      }

      // Writes get a fresh connection. On a kept-alive one the server may close
      // it just as the request is sent, which cannot be told apart from a lost
      // response.
      if (method !== 'GET') {
        options.agent = false;
      }

      const client = isHttps ? https : http;
      const req = client.request(options, (res) => {
        let data = '';
        let dataSize = 0;

        res.on('data', (chunk: Buffer) => {
          dataSize += chunk.length;
          if (dataSize > MAX_RESPONSE_SIZE) {
            reject(new Error(`Request failed: Response too large (>${MAX_RESPONSE_SIZE / 1024 / 1024} MB)`));
            req.destroy();
            return;
          }
          data += chunk;
        });

        // A connection lost mid-response emits no 'end'
        res.on('close', () => {
          if (!res.complete) {
            reject(new Error('Request failed: ECONNRESET, response incomplete'));
          }
        });

        res.on('end', () => {
          const statusCode = res.statusCode || 500;

          if (statusCode >= 200 && statusCode < 300) {
            try {
              const json = JSON.parse(data);
              resolve(json);
            } catch {
              resolve(data);
            }
            return;
          }

          // Extract error message from response body
          let errorMessage: string;
          try {
            const json = JSON.parse(data);
            // Support both {error, message} and {message} structures.
            // Use ?? to avoid falsy-value bugs (empty string is a valid message).
            errorMessage = json.message ?? json.error ?? this.getDefaultErrorMessage(statusCode);
          } catch {
            // Non-JSON response: an XML error body of the API Endpoints plugin,
            // otherwise (e.g. text/plain from osTicket) the raw body for ALL
            // status codes, not just 404
            const xmlMessage = OsTicketApiClient.xmlErrorMessage(data);
            if (xmlMessage !== null) {
              errorMessage = xmlMessage;
            } else if (data && data.trim() !== '') {
              // Truncate raw body to prevent huge error messages (e.g. HTML error pages)
              errorMessage = data.trim().substring(0, 500);
            } else {
              errorMessage = this.getDefaultErrorMessage(statusCode);
            }
          }

          reject(new OsTicketApiError(statusCode, `osTicket API error: ${errorMessage}`));
        });
      });

      req.setTimeout(this.timeoutMs, () => {
        req.destroy();
        reject(new Error(`Request timeout after ${this.timeoutMs / 1000} seconds`));
      });

      req.on('error', (error) => {
        reject(new Error(`Request failed: ${error.message}`));
      });

      if (body) {
        const bodyString = JSON.stringify(body);
        // Set Content-Length explicitly to avoid chunked encoding.
        // Apache mod_proxy_fcgi can truncate chunked bodies for larger
        // payloads, causing php://input to be empty/incomplete on the server.
        req.setHeader('Content-Length', Buffer.byteLength(bodyString, 'utf-8'));
        req.write(bodyString);
      }

      req.end();
    });
  }

  /**
   * Message of an XML error body of the API Endpoints plugin
   * (<response><error>true</error><message>...</message></response>),
   * or null if the body is not one.
   * The pattern is anchored to that exact shape and has no overlapping
   * quantifiers, so a hostile body cannot make it backtrack: the plugin
   * escapes every '<' in the text.
   */
  private static xmlErrorMessage(data: string): string | null {
    const match = /^\s*(?:<\?xml[^>]*\?>\s*)?<response>\s*<error>[^<]*<\/error>\s*<message>([^<]*)<\/message>\s*<\/response>\s*$/.exec(data);
    if (!match) {
      return null;
    }

    const named: Record<string, string> = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' };
    return match[1]
      .replace(/&(?:(lt|gt|quot|apos|amp)|#(\d{1,7})|#x([0-9a-fA-F]{1,6}));/g,
        (entity, name?: string, dec?: string, hex?: string) => {
          if (name) return named[name];
          const code = dec !== undefined ? parseInt(dec, 10) : parseInt(hex as string, 16);
          return code <= 0x10ffff ? String.fromCodePoint(code) : entity;
        })
      .trim()
      .substring(0, 500);
  }

  /**
   * Get default error message for HTTP status code
   */
  private getDefaultErrorMessage(statusCode: number): string {
    const errorMap: Record<number, string> = {
      400: 'Bad Request - Invalid parameters',
      401: 'Unauthorized - Invalid API key',
      403: 'Forbidden - Access denied',
      404: 'Not Found - Resource not found',
      422: 'Unprocessable Entity - Duplicate or invalid relationship',
      500: 'Internal Server Error - osTicket API error',
      502: 'Bad Gateway - Backend server error',
      503: 'Service Unavailable - Server temporarily unavailable',
      504: 'Gateway Timeout - Backend server timeout',
    };

    return errorMap[statusCode] || `HTTP ${statusCode}`;
  }

  /**
   * Health check - verify API is reachable
   */
  async healthCheck(): Promise<boolean> {
    try {
      const url = new URL('/api/tickets/stats.json', this.apiUrl);
      await this.executeRequest('GET', url.toString());
      return true;
    } catch {
      return false;
    }
  }
}
