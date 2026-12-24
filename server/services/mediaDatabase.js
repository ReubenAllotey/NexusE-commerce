import mysql from "mysql2/promise";

/** Hostinger injects DATABASE_URL into the Node server environment.
 * Never import this module from storefront code or expose its configuration.
 */
export function mediaDatabaseOptions(env = process.env) {
  const raw = String(env.DATABASE_URL ?? "").trim();
  if (!raw) return null;
  let url;
  try {
    url = new URL(raw);
    if (url.protocol !== "mysql:" || !url.hostname || !url.username || !url.password || !url.pathname.slice(1) || url.hash) {
      throw new Error();
    }
    const database = decodeURIComponent(url.pathname.slice(1));
    if (database.includes("/") || database.includes("\0")) throw new Error();
    const tlsOptions = new Map([
      ["ssl", ["true", "1", "required", "verify-full", "verify_identity"]],
      ["sslmode", ["require", "verify-full"]],
      ["ssl-mode", ["required", "verify_identity"]],
    ]);
    for (const [key, value] of url.searchParams) {
      if (!tlsOptions.get(key)?.includes(value.toLowerCase())) throw new Error();
    }
    const useTls = env.MYSQL_SSL === "true" || url.searchParams.size > 0;
    return {
      host: url.hostname.replace(/^\[|\]$/g, ""),
      port: Number(url.port || 3306),
      user: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
      database,
      ...(useTls ? { ssl: { rejectUnauthorized: true } } : {}),
      connectionLimit: 5,
      waitForConnections: true,
      queueLimit: 20,
      connectTimeout: 5000,
      multipleStatements: false,
      enableCleartextPlugin: false,
      charset: "utf8mb4",
    };
  } catch {
    // URL parsing errors can contain the credential-bearing input.
    throw new Error("Invalid MySQL media database configuration.");
  }
}

export const MEDIA_SCHEMA_SQL = `CREATE TABLE IF NOT EXISTS nexus_media_assets (
  asset_id CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  content_type VARCHAR(32) CHARACTER SET ascii NOT NULL,
  byte_length INT UNSIGNED NOT NULL,
  width INT UNSIGNED NOT NULL,
  height INT UNSIGNED NOT NULL,
  content MEDIUMBLOB NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (asset_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`;

export function createMediaDatabase({ env = process.env, createPool = (options) => mysql.createPool(options) } = {}) {
  let pool;
  function getPool() {
    if (pool) return pool;
    const options = mediaDatabaseOptions(env);
    if (!options) return null;
    pool = createPool(options);
    return pool;
  }
  async function status() {
    if (!String(env.DATABASE_URL ?? "").trim()) {
      return { ok: false, configured: false, connected: false, schemaReady: false, code: "media_not_configured" };
    }
    let connection;
    try {
      connection = getPool();
      await connection.query({ sql: "SELECT 1", timeout: 5000 });
    } catch {
      return { ok: false, configured: true, connected: false, schemaReady: false, code: "media_connection_failed" };
    }
    try {
      await connection.query({ sql: "SELECT asset_id, content_type, byte_length, width, height, content, created_at FROM nexus_media_assets LIMIT 0", timeout: 5000 });
      return { ok: true, configured: true, connected: true, schemaReady: true };
    } catch {
      return { ok: false, configured: true, connected: true, schemaReady: false, code: "media_schema_unavailable" };
    }
  }
  async function initialize() {
    const connection = getPool();
    if (!connection) throw new Error("Media database is not configured.");
    await connection.query({ sql: MEDIA_SCHEMA_SQL, timeout: 10000 });
    return status();
  }
  async function close() {
    const current = pool;
    pool = undefined;
    if (current) await current.end();
  }
  async function storeAsset(asset) {
    const connection = getPool();
    if (!connection) throw new Error("Media not configured.");
    await connection.execute({
      sql: "INSERT INTO nexus_media_assets (asset_id, content_type, byte_length, width, height, content) VALUES (?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE asset_id = nexus_media_assets.asset_id",
      timeout: 10000,
    }, [asset.assetId, asset.contentType, asset.byteLength, asset.width, asset.height, asset.content]);
  }
  async function getAsset(assetId, { metadataOnly = false } = {}) {
    if (!/^[a-f0-9]{64}$/.test(assetId)) return null;
    const connection = getPool();
    if (!connection) throw new Error("Media not configured.");
    const [rows] = await connection.execute({
      sql: metadataOnly
        ? "SELECT content_type, byte_length FROM nexus_media_assets WHERE asset_id = ? LIMIT 1"
        : "SELECT content_type, byte_length, content FROM nexus_media_assets WHERE asset_id = ? LIMIT 1",
      timeout: 5000,
    }, [assetId]);
    const row = rows[0];
    if (!row) return null;
    if (row.content_type !== "image/webp" || !Number.isInteger(row.byte_length) || row.byte_length <= 0 || row.byte_length > 2 * 1024 * 1024 ||
        (!metadataOnly && (!Buffer.isBuffer(row.content) || row.content.length !== row.byte_length))) {
      throw new Error("Invalid media asset.");
    }
    return row;
  }
  return { status, initialize, close, storeAsset, getAsset };
}

// Lazy pool: importing the service does not connect to MySQL or affect checkout.
export const mediaDatabase = createMediaDatabase();
