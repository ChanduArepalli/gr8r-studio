# gr8r studio — engineering docs

The project's written memory: what exists, why it is built this way, and everything that changed.
Keep it current. When you add a module, change the schema or make a design decision, update the matching page in the same commit.

| Page                                       | What it covers                                                                                        |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| [architecture.md](architecture.md)         | System overview, request flow, and a module-by-module map of the SPA (`src/`) and the API (`server/`) |
| [database.md](database.md)                 | PostgreSQL 19 schema: every table, the migrations, triggers and invariants                            |
| [changelog.md](changelog.md)               | Dated record of every change, with the files touched and why                                          |
| [decisions.md](decisions.md)               | Design decisions (ADR-style) and known limitations                                                    |
| [testing.md](testing.md)                   | Test suites, how to run them, what each one covers                                                    |
| [../DEPLOY.md](../DEPLOY.md)               | Production runbook: Docker, VM folders vs S3, scaling, backups, SSO/SCIM setup, monitoring            |
| [../server/README.md](../server/README.md) | API reference: endpoints, configuration, environment variables                                        |
