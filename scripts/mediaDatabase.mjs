import { mediaDatabase } from "../server/services/mediaDatabase.js";
try {
  const action = process.argv[2];
  if (!["check", "init"].includes(action)) throw new Error("Expected check or init.");
  const result = action === "init" ? await mediaDatabase.initialize() : await mediaDatabase.status();
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exitCode = 1;
} catch {
  console.error("Media database command failed. Verify configuration and database permissions.");
  process.exitCode = 1;
} finally {
  try { await mediaDatabase.close(); } catch { process.exitCode = 1; }
}
