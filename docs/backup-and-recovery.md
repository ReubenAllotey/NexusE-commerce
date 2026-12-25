# Phase 5A — offline backups and disaster recovery

Supabase remains the source of truth for accounts, orders, payments and
shipping. Hostinger MySQL contains image bytes in `nexus_media_assets`.
A recoverable backup needs both. Product URLs alone cannot restore images.

**Not yet activated:** no cron, scheduled GitHub workflow, application endpoint,
database migration or production access is introduced. The script must be run
by the operator. This avoids additional ongoing egress while the quota is tight.

## Before the first backup

- Check current official Supabase usage and remaining quota. Exports consume
  egress even over direct Postgres/pooler connections; local compression does
  not undo that traffic. Start with one controlled run, not a daily schedule.
  Avoid a full catalog upload at the same time. If margin is insufficient,
  weigh the risk of losing unbacked data against remaining service headroom.
- Use your privately controlled Windows PC (BitLocker or equivalent encrypted
  disk; restrict directory access to your Windows account). Install the official
  Supabase CLI, Docker Desktop if required by the CLI, Node, tar and age
  (https://github.com/FiloSottile/age). Confirm `supabase db dump --help`
  supports `--remote=<ref>`. This runbook targets the modern CLI syntax.
- Confirm the NexusImports **project ref**, not the organization slug.
  Use `supabase login` locally; use the CLI's secure password prompt or a
  temporary process-only secret from your password manager. Never put a
  DB password, PAT, Paystack keys, SMTP password, VAPID private key, or age
  identity in Git, CLI arguments, messages, screenshots or build logs.
- Save the repository commit SHA, project settings, custom extensions,
  migration history and deployment configuration in a private recovery log.
  Keep credential values in your password manager. If Supabase Vault or
  pgsodium is used, securely preserve the project's root encryption key
  separately according to the official Supabase migration guide. The SQL
  dump cannot replace that key.
- Schedule a quiet backup window, with catalog editing and schema migration
  suspended. Separate SQL dumps and the two databases are NOT one atomic
  snapshot. Do not claim point-in-time recovery. Do not stop payment
  reconciliation just to produce a backup.

## 1. Create a fresh private folder and an encryption key (once)

Run from the Nexus repository in PowerShell. Example folder names; keep the
identity on a separate protected drive or secured vault, not alongside the
backup copies. Only the public recipient is passed to the sealing command.

```powershell
New-Item -ItemType Directory -Path "$HOME\NexusBackups\run-001"
# Choose a separate protected location; never place the key inside the repo.
age-keygen -o "E:\NexusRecovery\identity.txt"
age-keygen -y "E:\NexusRecovery\identity.txt"
```

The second command returns an `age1...` public recipient. Keep at least one
separately secured copy of the identity; lost identity means lost recovery.

## 2. Export Supabase (read-only)

Substitute the actual project ref and use a **new** protected folder each time.

```powershell
node scripts/backupNexus.mjs capture --project YOUR_PROJECT_REF --folder "$HOME\NexusBackups\run-001"
```

This captures role definitions, schema, COPY-format table data and migration
history. The separate schema/data operations do not have a shared snapshot.
All five dump commands must finish successfully before proceeding. If the
project does not have a migration history schema, use the official manual
role/schema/data export procedure; record that history is absent. For a
failed or interrupted capture, inspect and use a new folder rather than
attempting to seal partial exports.

Supabase-managed schemas have special dump/restore requirements. Check
privately that the data export includes authentication users and identities
as well as public application tables; if not, follow the official CLI
restore guide and capture missing auth data before continuing. The repo
contains custom triggers on auth.users, including profile creation and
email changes; review the migration files and preserve any additional
live-managed-schema customizations (e.g. as managed-schema.sql). Capture
Storage API object files separately (storage-files.tar if applicable).
Check the Storage dashboard to ensure none are unexpectedly present.
A database dump captures metadata, not Storage API objects.

## 3. Export Hostinger media

1. In Hostinger hPanel select Websites → nexus hub → Databases → phpMyAdmin.
2. Select the existing Nexus media database, not information_schema.
3. Run the following read-only inventory and note the counts privately:
   ```sql
   SELECT COUNT(*) AS assets, COALESCE(SUM(byte_length), 0) AS bytes
   FROM nexus_media_assets;
   ```
4. In Export use Custom → SQL. Include structure and data,
   `nexus_media_assets`, and the option to output binary columns in
   hexadecimal if offered. Keep all image payloads; do not export just
   asset IDs or metadata. Save the downloaded SQL as `media.sql` in the
   same private backup folder. Verify the SQL has the table definition
   and image data (without printing customer/product payloads).
5. Do not remove any original images or delete old records.

## 4. Seal, verify and copy

```powershell
node scripts/backupNexus.mjs seal --folder "$HOME\NexusBackups\run-001" --recipient "YOUR_AGE_PUBLIC_RECIPIENT" --output "$HOME\NexusBackups\run-001.tar.age"
node scripts/backupNexus.mjs verify --archive "$HOME\NexusBackups\run-001.tar.age" --identity "E:\NexusRecovery\identity.txt"
```

Sealing requires all four primary SQL files. It includes optional paired
migration history, managed-schema customizations and storage object archive
if present; it records SHA-256 and byte lengths in an encrypted manifest.
Existing output is never overwritten. Verification authenticates decryption
and checks the archive listing, not SQL completeness or restorability.

Keep the encrypted archive in at least two independent locations (for example
an offline USB drive and a private, access-controlled cloud drive). Verify
the copied archive with the same command. Do not upload plaintext SQL, the
identity or a recovery log containing secrets. Keep plaintext staging in
restricted encrypted storage until both copies are verified, then remove it
according to your retention policy. Do not commit any production backups.

## 5. Restoration rehearsal — required before relying on the backup

Restore **only to isolated, disposable targets** with new connection settings.
Do not point the storefront, webhooks, SMTP, push or scheduled workers at
these targets; use sandbox payment settings and disable outbound workers.
Do not run destructive SQL in production or restore directly onto production.

- Decrypt to a fresh protected folder and inspect the manifest. Check each
  extracted file's SHA-256 (PowerShell: Get-FileHash -Algorithm SHA256).
- Follow the official Supabase CLI migration documentation for roles, schema,
  data, migrations, platform defaults and managed auth/storage customizations.
  Reapply correct grants and RLS and verify no privilege drift. Configure
  Auth redirect URLs, SMTP, OAuth, extensions, edge functions and scheduled
  jobs individually; do not enable live jobs in the rehearsal. Restore
  storage objects independently if any exist.
- Import media.sql into a fresh isolated MySQL database with binary data intact.
  Compare asset count, size and content SHA-256 to expected IDs; check media
  references in catalog and historical orders resolve using the test app.
- Reconcile source vs restored counts for auth.users/profiles, products,
  orders/order_items, payments and shipping balances, import_batches,
  notifications, guest_checkout_followups and push_delivery_queue. Validate
  test login, role isolation, password reset, cart, guest checkout, settlement
  idempotency and worker queues without real customer notifications or charges.
- Record successful completion and actual recovery time. Archive readability
  is not a restore rehearsal; until a rehearsal passes, recovery is unproven.
- If production fails, stop new checkout safely, preserve Paystack payment
  references and reconcile successful payments created after the backup.
  Restore into new isolated targets, validate, then plan a controlled cutover
  and rollback. Do not resume workers until duplicate notifications and
  settlement risks have been reviewed.

## 6. Scheduling decision (Phase 5B)

Measure the first real export's size, duration and change in Supabase usage.
Then choose frequency based on remaining egress and acceptable data loss
(RPO). A daily target may be desirable for orders, but should not be enabled
blindly near the cap. Also schedule Hostinger media exports whenever catalog
images change. Automate only after testing credentials, encrypted off-site
copy, error reporting and restore; keep encryption identity separate from
scheduled capture. Neither this guide nor the script schedules any job.

## Official references
- https://supabase.com/docs/guides/platform/backups
- https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore
- https://supabase.com/docs/guides/platform/manage-your-usage/egress
- https://www.hostinger.com/support/4529011-how-to-export-a-database-with-phpmyadmin-in-hostinger/
- https://github.com/FiloSottile/age
