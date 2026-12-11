# Contributing to osTicket MCP Server

## Development Setup

```bash
git clone https://github.com/markus-michalski/claude-mcp-osTicket.git
cd claude-mcp-osTicket
npm install

# Configure environment: the server reads ~/.claude/mcp-servers/osticket/.env
# or the environment of the process, not a .env in the working directory
mkdir -p ~/.claude/mcp-servers/osticket
cp -n .env.example ~/.claude/mcp-servers/osticket/.env
# Edit that file with your osTicket API credentials

# Build TypeScript
npm run build
```

## Code Style

- **Language:** TypeScript (strict mode)
- **Indentation:** 2 spaces
- **Linting:** ESLint (`npm run lint`)
- **Type checking:** `npm run type-check`
- **Comments:** English

## Architecture

```
src/
  index.ts                      # Entry point: MCP server setup + all 12 tool registrations (server.registerTool)
  constants.ts                  # Shared constants (limits, timeout, server name/version)
  config/
    Configuration.ts            # Env/.env loading and validation
  schemas/
    index.ts                    # Zod input schemas + inferred types for every tool
  infrastructure/
    http/                       # OsTicketApiClient (HTTP client) + response types
    errors/                     # OsTicketApiError, WriteOutcomeUnknownError
    logging/                    # Logger
  utils/
    attachments.ts              # Read local files to attach / save downloaded attachments
    formatError.ts              # Error text returned to the MCP client
tests/                          # node:test suites, run against a local fake osTicket
```

### Adding a New MCP Tool

1. Add the Zod input schema (and inferred type) in `src/schemas/index.ts`.
2. Register the tool in `src/index.ts` with `server.registerTool(name, { title, description, inputSchema, annotations }, handler)`.
3. Set all four tool annotations (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`).
4. Return errors via `formatError(...)` (`src/utils/formatError.ts`) with `isError: true` (never leak raw error text).

## Development Commands

```bash
npm run build       # Compile TypeScript
npm run dev         # Run with tsx (hot reload)
npm run lint        # ESLint
npm test            # Tests (Node test runner)
npm run type-check  # TypeScript check without emit
npm run watch       # Compile in watch mode
```

## Commits

Use [Conventional Commits](https://www.conventionalcommits.org/):

```
feat: add new MCP tool
fix: correct a bug
docs: update documentation
refactor: restructure code
```

## Pull Requests

1. Create a feature branch from `main`
2. Make your changes
3. Ensure `npm run type-check`, `npm run lint`, `npm run build` and `npm test` pass
4. Open a PR with a clear description
