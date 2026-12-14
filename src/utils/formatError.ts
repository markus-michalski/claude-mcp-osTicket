import { AttachmentError } from '../infrastructure/errors/AttachmentError.js';
import { OsTicketApiError } from '../infrastructure/errors/OsTicketApiError.js';
import { WriteOutcomeUnknownError } from '../infrastructure/errors/WriteOutcomeUnknownError.js';

/**
 * Format error message with actionable suggestions based on error type
 */
export function formatError(error: unknown, context: string): string {
  if (error instanceof WriteOutcomeUnknownError) {
    return `Error: ${context} - osTicket did not confirm the request (timeout, lost connection or gateway error). ` +
      'The operation may have succeeded. Check the ticket in osTicket before repeating it.';
  }

  if (error instanceof AttachmentError) {
    return `Error: ${context} - ${error.message}`;
  }

  // Use structured status code matching for OsTicketApiError
  if (error instanceof OsTicketApiError) {
    // The API Endpoints plugin answers a missing Subticket Manager plugin with
    // 500 and this message
    if (error.statusCode === 500 && /^osTicket API error: Subticket plugin not available\b/.test(error.message)) {
      return `Error: ${context} - The Subticket Manager plugin is not installed or not active in osTicket. ` +
        'Install and enable it to use the subticket tools.';
    }

    // osTicket core answers this for a URL no plugin route serves: the API
    // Endpoints plugin is too old (before 3.0.0), not installed or disabled
    if (error.statusCode === 400 && /^osTicket API error: URL not supported/i.test(error.message)) {
      return `Error: ${context} - osTicket does not know this API URL. ` +
        'Install and enable the API Endpoints plugin 3.0.0 or later.';
    }

    const suggestions: Record<number, string> = {
      401: 'Authentication failed. Check OSTICKET_API_KEY is valid and active.',
      403: 'Permission denied. Ensure the API key has required permissions in osTicket Admin Panel.',
      404: 'Resource not found. Verify the ticket number is correct and exists in osTicket.',
    };

    const suggestion = suggestions[error.statusCode];
    if (suggestion) {
      return `Error: ${context} - ${suggestion}`;
    }

    return `Error: ${context} - ${error.message}`;
  }

  // Sanitize non-API errors to prevent leaking internal details (hostnames, IPs, ports)
  if (error instanceof Error) {
    const msg = error.message;

    if (msg.includes('timeout') || msg.includes('ETIMEDOUT')) {
      return `Error: ${context} - Request timed out. Check osTicket server status.`;
    }
    if (msg.includes('ECONNREFUSED') || msg.includes('ECONNRESET')) {
      return `Error: ${context} - Cannot connect to osTicket server.`;
    }
    if (msg.includes('ENOTFOUND')) {
      return `Error: ${context} - osTicket host not reachable. Check OSTICKET_API_URL.`;
    }
    if (msg.includes('EPROTO') || msg.includes('ERR_TLS')) {
      return `Error: ${context} - TLS/SSL connection error. Check certificate configuration.`;
    }
    if (msg.includes('Invalid ticket number')) {
      return `Error: ${context} - ${msg}`;
    }

    // Fallback: do NOT expose raw error messages that may contain internal details
    return `Error: ${context} - Unexpected error occurred. Check server logs for details.`;
  }

  return `Error: ${context} - Unknown error occurred.`;
}
