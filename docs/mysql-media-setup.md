# Hostinger MySQL media foundation

Hostinger injects `DATABASE_URL` in the Node.js app environment. Keep it private.
The optional `MYSQL_SSL=true` requests certificate-verified TLS if required by the provider.
Existing Supabase credentials and all order, payment and auth flows remain unchanged.

1. Select the media database created for Nexus in Hostinger phpMyAdmin.
2. Execute `docs/mysql-media-schema.sql` in that database (not the Supabase SQL editor).
   Alternatively run `npm run media:init` in the Node runtime with its environment configured.
3. Run `npm run media:check` in the same environment, or request
   `GET /api/admin/media/status` with the existing administrator bearer token.
   A successful response reports `configured`, `connected`, and `schemaReady` as true.
   The API never returns connection info or database errors.
4. The schema uses content-addressed SHA-256 identifiers to support deduplication,
   and a binary payload to avoid Base64 expansion. In the admin editor, new image
   files are uploaded before product records are saved. Existing external URLs
   are preserved; embedded images are converted when the product is saved.
   Images are served as optimized, immutable WebP files from the Node app.
   Existing products are not automatically bulk-migrated.

After deploying, create a test product with a main image, gallery and variant
images. Confirm all images appear on the storefront and persist after reload.
Edit the test product and upload the same image twice; the stored asset IDs
should match. Confirm the product image fields in Supabase hold paths beginning
with `/api/media/`, not embedded data. Verify the actual row count and bytes:

```sql
SELECT COUNT(*) AS image_count, COALESCE(SUM(byte_length), 0) AS total_bytes
FROM nexus_media_assets;
```

Never automatically delete unreferenced assets until all product, order and
historical image references have been audited. Back up the database regularly.

The migration is additive and idempotent. Do not drop the table or delete assets
as part of deployment: an app rollback must leave existing data intact.
