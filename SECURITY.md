# Security Policy

## Reporting a Vulnerability

Please **do not** open public GitHub issues or pull requests for security vulnerabilities.

Instead, report vulnerabilities privately through **GitHub Private Vulnerability Reporting**:

- https://github.com/Syngnat/GoNavi/security/advisories/new

When reporting, please include:

- Affected GoNavi version / commit and runtime mode (Desktop, Web, CLI, or MCP server)
- Target database engine and version
- Minimal reproduction steps or proof-of-concept
- Potential impact and any suggested mitigation

We aim to acknowledge reports promptly, coordinate fixes before public disclosure (following standard 90-day coordinated disclosure practices), and credit reporters / request CVE IDs via GitHub Security Advisories when appropriate.

## Supported Versions

Security fixes are backported to the latest stable release line on `main` and integrated on `dev`:

| Version | Supported |
| --- | --- |
| Latest stable release (`main`) | Yes |
| Active development (`dev`) | Yes |
| Older releases | No (please upgrade to the latest release) |

## Security Boundaries & Deployment Recommendations

### Read-Only Connections and AI / MCP `readonly` Mode

GoNavi enforces a two-layer defense-in-depth boundary for connections marked read-only (`ReadOnly` / `RestrictScriptExecution`) and for AI / MCP / CLI `readonly` safety mode:

1. **Static SQL inspection (Layer 1)**: Rejects mutating statements and known side-effecting or privileged function calls (such as sequence mutations, session/configuration controls, server filesystem/`adminpack`/large-object helpers, dynamic SQL wrappers, and `dblink*`).
2. **Database-enforced read-only transactions (Layer 2)**: Executes allowed read queries inside rolled-back read-only transactions (`BEGIN READ ONLY`, `START TRANSACTION READ ONLY`, or `PRAGMA query_only = ON`) and enforces `default_transaction_read_only=on` on PostgreSQL-family read-only DSNs.

**Important server-side boundary:**

Client-enforced read-only transactions cannot prevent **pre-existing server-side user-defined functions (UDFs)** from performing side effects outside the current read-only transaction — for example:

- A PostgreSQL UDF that opens a separate outbound read-write connection via `dblink` / `dblink_exec`
- A PostgreSQL UDF that signals or terminates other sessions via `pg_terminate_backend` / `pg_cancel_backend`
- A privileged or `SECURITY DEFINER` function that accesses server files or external resources

**Recommended hardening for production and MCP/AI deployments:**

- Always connect GoNavi read-only connections using a **dedicated least-privilege database role** (read-only table grants only; no `SUPERUSER`, no `pg_signal_backend`, and no `EXECUTE` privileges on extensions/functions such as `dblink`, `adminpack`, or server-side large-object helpers).
- Keep `GONAVI_MCP_SCHEMA_ONLY=true` (the default) unless MCP SQL execution is explicitly required.
