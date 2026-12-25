import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm, symlink, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { capturePlan, inventory, validateListing, requiredFiles, seal, verify } from "./backupNexus.mjs";

const ref = "abcdefghijklmnopqrst";
test("capture targets an explicitly selected Supabase ref, only using read-only dump commands", () => {
  const plan = capturePlan(ref, "/backup");
  assert.equal(plan.length, 5);
  assert.ok(plan.every(({args}) => args.slice(0, 3).join(" ") === "db dump --remote=" + ref));
  assert.ok(plan.find(x=>x.name==="data.sql").args.includes("--data-only"));
  assert.ok(plan.find(x=>x.name==="roles.sql").args.includes("--role-only"));
  assert.ok(plan.find(x=>x.name==="history-data.sql").args.includes("supabase_migrations"));
  assert.throws(()=>capturePlan("postgres://secret@example.test", "/backup"), /project reference/);
  assert.throws(()=>capturePlan("--linked", "/backup"), /project reference/);
});
async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(),"nexus-backup-test-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  for (const name of requiredFiles) await writeFile(join(dir,name),"-- synthetic "+name);
  return dir;
}
test("inventory requires nonempty regular inputs and records SHA-256; rejects incomplete history", async t => {
  const dir=await fixture(t);
  let files=await inventory(dir);
  assert.deepEqual(files.map(item=>item.name), requiredFiles);
  assert.equal(files[0].sha256,createHash("sha256").update("-- synthetic roles.sql").digest("hex"));
  await writeFile(join(dir,"history-schema.sql"),"-- synthetic");
  await assert.rejects(inventory(dir),/both schema and data/);
  await writeFile(join(dir,"history-data.sql"),"-- synthetic");
  assert.equal((await inventory(dir)).length,6);
  await writeFile(join(dir,"media.sql"),"");
  await assert.rejects(inventory(dir),/empty/);
  await rm(join(dir,"media.sql"));
  await assert.rejects(inventory(dir),/ENOENT/);
  if (process.platform !== "win32") {
    await symlink(join(dir,"roles.sql"),join(dir,"media.sql"));
    await assert.rejects(inventory(dir),/not a regular file/);
  }
});
test("archive listing rejects missing, duplicate, unsafe and unexpected entries", () => {
  const listing=[...requiredFiles,"backup-manifest.json"].join("\n");
  assert.equal(validateListing(listing).length,5);
  for (const bad of [listing+"\n../secret",listing+"\nroles.sql",listing+"\n.env",listing.replace("media.sql\n",""),listing+"\nhistory-data.sql"]) {
    assert.throws(()=>validateListing(bad),/expected backup files/);
  }
});
test("seal refuses repository paths, secret identities and an existing output before encryption", async t=>{
  const dir=await fixture(t);
  const recipient="age1"+"q".repeat(58);
  await assert.rejects(seal({folder:process.cwd(),output:join(dir,"backup.tar.age"),recipient}),/outside the application repository/);
  await assert.rejects(seal({folder:dir,output:join(dir,"backup.tar.age"),recipient:"AGE-SECRET-KEY-1EXAMPLE"}),/public recipient/);
  await writeFile(join(dir,"backup.tar.age"),"existing");
  await assert.rejects(seal({folder:dir,output:join(dir,"backup.tar.age"),recipient}),/already exists/);
  assert.equal(await readFile(join(dir,"backup.tar.age"),"utf8"),"existing");
});
const hasAge = ["age", "age-keygen", "tar"].every(name => spawnSync(name,["--version"],{stdio:"ignore"}).status===0);
test("real age encryption, authenticated verification and corruption rejection", {skip:!hasAge},async t=>{
  const dir=await fixture(t);
  const identity=join(dir,"identity.txt");
  const gen=spawnSync("age-keygen",["-o",identity],{encoding:"utf8"});
  assert.equal(gen.status,0);
  const recipient=spawnSync("age-keygen",["-y",identity],{encoding:"utf8"}).stdout.trim();
  const archive=join(dir,"backup.tar.age");
  await seal({folder:dir,output:archive,recipient});
  assert.equal((await verify({archive,identity})).length,5);
  const bytes=await readFile(archive); bytes[bytes.length-1]^=1;
  await writeFile(archive,bytes);
  await assert.rejects(verify({archive,identity}));
});
