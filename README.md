# osTicket MCP Server

**Model Context Protocol Server for osTicket integration in Claude Code** - Manage support tickets directly from your AI assistant.

## 📖 Documentation

**📚 [Complete Documentation & FAQ](https://faq.markus-michalski.net/en/mcp/osticket)**

The comprehensive guide includes:
- Installation instructions
- Configuration examples
- All 12 MCP tools with parameters
- Troubleshooting guide
- Best practices & workflows

## ⚡ Quick Start

```bash
# 1. Clone repository
git clone https://github.com/markus-michalski/claude-mcp-osTicket.git ~/.claude/mcp-servers/osticket

# 2. Install dependencies
cd ~/.claude/mcp-servers/osticket
npm install

# 3. Configure environment
cp .env.example .env
# Edit .env with your osTicket API credentials

# 4. Build TypeScript
npm run build

# 5. Restart Claude Code
```

## 🔑 Requirements

- **Node.js 18+**
- **osTicket instance** with REST API enabled
- **[API Endpoints Plugin](https://github.com/markus-michalski/osticket-plugins/tree/main/api-endpoints)** 3.0.0 or later installed on osTicket
- **osTicket API Key** with appropriate permissions

## 🛠️ Available Tools

### Core Ticket Management
- `osticket_get_ticket` - Retrieve complete tickets with all messages
- `osticket_list_tickets` - List tickets with filters (status, department, pagination)
- `osticket_search_tickets` - Full-text search across ticket subjects and numbers
- `osticket_get_stats` - Get aggregated ticket statistics
- `osticket_create_ticket` - Create new tickets with Markdown support
- `osticket_update_ticket` - Modify ticket properties (status, department, assignee, etc.)
- `osticket_delete_ticket` - Permanently delete tickets
- `osticket_download_attachment` - Download a ticket attachment by file ID to a local temp file

### Subticket Management (NEW)
- `osticket_get_parent_ticket` - Get parent ticket of a subticket
- `osticket_get_child_tickets` - Get list of child tickets (subtickets)
- `osticket_create_subticket_link` - Create parent-child relationship between tickets
- `osticket_unlink_subticket` - Remove parent-child relationship

**Note:** Subticket tools require the [Subticket Manager Plugin](https://github.com/markus-michalski/osticket-plugins/tree/main/subticket-manager) to be installed and active on osTicket.

## 🤝 Contributors

- [LuRy (lukyrys)](https://github.com/lukyrys): support for alphanumeric ticket numbers ([#7](https://github.com/markus-michalski/claude-mcp-osTicket/pull/7))

Want to help? See [CONTRIBUTING.md](./CONTRIBUTING.md).

## 📄 License

MIT License - See [LICENSE](./LICENSE) for details

## 👤 Author

**Markus Michalski**
- Website: [markus-michalski.net](https://markus-michalski.net)
- GitHub: [@markus-michalski](https://github.com/markus-michalski)

## 🔗 Links

- **[📚 Full Documentation](https://faq.markus-michalski.net/en/mcp/osticket)** (English)
- **[📚 Vollständige Dokumentation](https://faq.markus-michalski.net/de/mcp/osticket)** (Deutsch)
- [API Endpoints Plugin](https://github.com/markus-michalski/osticket-plugins/tree/main/api-endpoints)
- [Changelog](./CHANGELOG.md)
