/**
 * Operator-only backup tooling. No web endpoint, background job, or production
 * access by default. SQL exports and age identity must live outside the repo.
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, mkdtemp, realpath, rm, stat, writeFile, link } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { pipeline } from "node:stream/promises";
import { parseArgs } from "node:util";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const requiredFiles = ["roles.sql", "schema.sql", "data.sql", "media.sql"];
const optionalFiles = ["history-schema.sql", "history-data.sql", "managed-schema.sql", "storage-files.tar"];
const manifestName = "backup-manifest.json";

function outsideRepo(path) {
  const rel = relative(repo, path);
  if (rel === "" || (rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel)) || rel.split(/[\\/]/).includes(".git")) {
    throw new Error("Use a private directory outside the application repository.");
  }
  return path;
}
async function privateDirectory(path) {
  const canonical = outsideRepo(await realpath(resolve(path)));
  if (!(await stat(canonical)).isDirectory()) throw new Error("Expected a directory.");
  return canonical;
}
async function noExisting(path) {
  try { await lstat(path); } catch (err) { if (err.code === "ENOENT") return; throw err; }
  throw new Error("Output already exists; choose a new name.");
}
async function regularFile(path) {
  const info = await lstat(path);
  if (!info.isFile() || info.size === 0) throw new Error("Required backup input is empty or not a regular file: " + path);
  return info;
}
export function capturePlan(project, folder) {
  if (!/^[a-z0-9]{20}$/.test(project)) throw new Error("Enter the exact 20-character Supabase project reference, not a URL or password.");
  const base = ["db", "dump", "--remote=" + project];
  return [
    ["roles.sql", ["--role-only"]],
    ["schema.sql", []],
    ["data.sql", ["--use-copy", "--data-only", "-x", "storage.buckets_vectors", "-x", "storage.vector_indexes"]],
    ["history-schema.sql", ["--schema", "supabase_migrations"]],
    ["history-data.sql", ["--use-copy", "--data-only", "--schema", "supabase_migrations"]],
  ].map(([name, flags]) => ({name, args: [...base, "-f", join(folder, name), ...flags]}));
}

function command(name, args, stdio = "inherit") {
  const child = spawn(name, args, { shell: false, stdio, windowsHide: true });
  const done = new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code, signal) => code === 0 ? resolve() : reject(new Error(name + " failed (" + (code ?? signal) + ").")));
  });
  return {child, done};
}
async function transfer(left, right) {
  try {
    await Promise.all([pipeline(left.child.stdout, right.child.stdin), left.done, right.done]);
  } catch (err) {
    left.child.kill(); right.child.kill();
    await Promise.allSettled([left.done, right.done]);
    throw err;
  }
}
export async function capture({project, folder}) {
  const dir = await privateDirectory(folder);
  const plan = capturePlan(project, dir);
  for (const item of plan) await noExisting(join(dir, item.name));
  const stage = await mkdtemp(join(dir, ".nexus-capture-"));
  try {
    for (const item of capturePlan(project, stage)) {
      console.log("Exporting " + item.name + " from project " + project);
      await command("supabase", item.args).done;
      await regularFile(join(stage, item.name));
    }
    // Publish only after all export commands have succeeded. The destination
    // must be a fresh, exclusively controlled directory.
    for (const item of plan) await link(join(stage, item.name), join(dir, item.name));
    console.log("Supabase exports finished. Export the Hostinger media DB to media.sql before sealing.");
  } finally {
    await rm(stage, {recursive:true, force:true});
  }
}

async function fileSha(path) {
  const sha = createHash("sha256");
  for await (const chunk of createReadStream(path)) sha.update(chunk);
  return sha.digest("hex");
}
export async function inventory(folder) {
  const files = [];
  for (const name of [...requiredFiles, ...optionalFiles]) {
    const path = join(folder, name);
    try {
      const info = await regularFile(path);
      files.push({name, bytes: info.size, sha256: await fileSha(path)});
    } catch (err) {
      if (err.code === "ENOENT" && optionalFiles.includes(name)) continue;
      throw err;
    }
  }
  const names = files.map(item => item.name);
  if (names.includes("history-schema.sql") !== names.includes("history-data.sql")) {
    throw new Error("Migration history requires both schema and data exports.");
  }
  return files;
}

export function validateListing(listing) {
  const names = listing.trim().split(/\r?\n/).filter(Boolean);
  const allowed = [...requiredFiles, ...optionalFiles, manifestName];
  if (new Set(names).size !== names.length || names.some(name => !allowed.includes(name))
      || [...requiredFiles, manifestName].some(name => !names.includes(name))
      || names.includes("history-schema.sql") !== names.includes("history-data.sql")) {
    throw new Error("Archive does not contain the expected backup files.");
  }
  return names;
}

export async function seal({folder, output, recipient}) {
  if (!/^age1[0-9a-z]{58}$/.test(recipient)) throw new Error("Provide an age X25519 public recipient (age1...), not its secret key.");
  const dir = await privateDirectory(folder);
  const destination = join(await privateDirectory(dirname(resolve(output))), basename(resolve(output)));
  if (!destination.endsWith(".tar.age")) throw new Error("Use a .tar.age output filename.");
  await noExisting(destination);
  const files = await inventory(dir);
  const temp = await mkdtemp(join(dirname(destination), ".nexus-backup-"));
  const archive = join(temp, "encrypted.tar.age");
  try {
    await writeFile(join(temp, manifestName), JSON.stringify({format: 1, createdAt: new Date().toISOString(), files}, null, 2), {mode: 0o600, flag: "wx"});
    const tar = command("tar", ["-c", "-f", "-", "-C", dir, ...files.map(item => item.name), "-C", temp, manifestName], ["ignore", "pipe", "inherit"]);
    const age = command("age", ["-r", recipient, "-o", archive], ["pipe", "inherit", "inherit"]);
    await transfer(tar, age);
    await regularFile(archive);
    // Same-filesystem exclusive publication: never overwrite an earlier backup.
    await link(archive, destination);
    console.log("Encrypted archive created: " + destination);
    console.log("Verify with your offline identity before relying on it; source exports are unchanged.");
  } finally {
    await rm(temp, {recursive:true, force:true});
  }
}

export async function verify({archive, identity}) {
  const input = await realpath(resolve(archive));
  const key = await realpath(resolve(identity));
  outsideRepo(input); outsideRepo(key);
  await regularFile(input); await regularFile(key);
  const age = command("age", ["-d", "-i", key, input], ["ignore", "pipe", "inherit"]);
  const tar = command("tar", ["-t", "-f", "-"], ["pipe", "pipe", "inherit"]);
  let listing = "";
  tar.child.stdout.setEncoding("utf8");
  tar.child.stdout.on("data", chunk => {
    listing += chunk;
    if (listing.length > 65536) { tar.child.kill(); age.child.kill(); }
  });
  await transfer(age, tar);
  const names = validateListing(listing);
  console.log("Authenticated archive and expected files verified: " + names.join(", "));
  console.log("This is not a restore test. Restore into an isolated database before relying on recovery.");
  return names;
}

async function main() {
  const {positionals, values} = parseArgs({allowPositionals:true, options: {
    project:{type:"string"}, folder:{type:"string"}, recipient:{type:"string"}, output:{type:"string"},
    archive:{type:"string"}, identity:{type:"string"},
  }});
  const mode = positionals[0];
  const fields = {"capture": ["project", "folder"], "seal": ["folder", "recipient", "output"], "verify": ["archive", "identity"]}[mode];
  if (positionals.length !== 1 || !fields || fields.some(key => !values[key]) || Object.keys(values).some(key => !fields.includes(key))) {
    throw new Error("Usage: node scripts/backupNexus.mjs capture --project REF --folder DIR | seal --folder DIR --recipient AGE_PUBLIC_KEY --output FILE.tar.age | verify --archive FILE.tar.age --identity KEY_FILE");
  }
  await ({capture, seal, verify}[mode])(values);
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(err => { console.error("Backup operation failed: " + err.message); process.exitCode = 1; });
}
