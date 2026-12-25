import { Buffer } from "node:buffer";
import test from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { GEMINI_AI_BASE, createProductContentGenerator, readProductContentBody } from "./productContentAi.js";
const input = { productName: "Rice container", category: "Kitchen", productFacts: "2 litre capacity", variations: ["Color: white"], price: 99, image: "data:image/jpeg", customerEmail: "private@example.com" };
const draft = { description: "A rice container.", overview: "A container with a 2 litre capacity.", features: ["2 litre capacity"], perks: ["Choose the white option."] };
const response = (content = JSON.stringify(draft)) => new Response(JSON.stringify({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: content }] } }] }));
const create = (fetchImpl, overrides = {}) => createProductContentGenerator({ apiKey: "test-key", model: "gemini-test-model", fetchImpl, cooldownMs: 0, ...overrides });

test("Gemini receives only product facts, in one authenticated call", async () => {
  let calls = 0;
  const generate = create(async (url, options) => {
    calls++;
    assert.equal(url, `${GEMINI_AI_BASE}/gemini-test-model:generateContent`);
    assert.equal(options.headers["x-goog-api-key"], "test-key");
    assert.equal(options.headers.Authorization, undefined);
    assert.equal(options.redirect, "error");
    const body = JSON.parse(options.body);
    assert.equal(body.generationConfig.maxOutputTokens, 900);
    assert.equal(body.generationConfig.responseMimeType, "application/json");
    assert.deepEqual(body.generationConfig.responseJsonSchema.required, ["description", "overview", "features", "perks"]);
    const facts = JSON.parse(body.contents[0].parts[0].text);
    assert.equal(facts.productFacts, "2 litre capacity");
    assert.deepEqual(facts.variations, ["Color: white"]);
    assert.ok(!("price" in facts) && !("image" in facts) && !("customerEmail" in facts));
    assert.match(body.systemInstruction.parts[0].text, /Do not invent/);
    return response();
  });
  assert.deepEqual(await generate(input), draft);
  assert.equal(calls, 1);
});

test("missing config and insufficient product details never call provider", async () => {
  const never = async () => assert.fail("unexpected provider call");
  await assert.rejects(create(never, { apiKey: "" })(input), { status: 503 });
  await assert.rejects(create(never, { model: "" })(input), { status: 503 });
  await assert.rejects(create(never)({ productName: "Rice container", price: 100 }), { status: 400 });
  await assert.rejects(create(never)({ category: "Kitchen" }), { status: 400 });
});

test("accepts empty lists when facts are limited and rejects invalid or excessive output", async () => {
  const limited = { ...draft, features: [], perks: [] };
  assert.deepEqual(await create(async () => response("\x60\x60\x60json\n" + JSON.stringify(limited) + "\n\x60\x60\x60"))(input), limited);
  for (const invalid of ["bad json", JSON.stringify({ ...draft, features: "capacity" }), JSON.stringify({ ...draft, perks: ["first\nsecond"] }), JSON.stringify({ ...draft, overview: "" }), JSON.stringify({ ...draft, unexpected: true })]) {
    await assert.rejects(create(async () => response(invalid))(input), { status: 502 });
  }
});

test("provider failures return friendly messages without revealing upstream body", async () => {
  for (const [provider, status] of [[401,503], [403,503], [402,503], [429,429], [400,502], [404,502], [500,502]]) {
    await assert.rejects(create(async () => new Response("private provider content", { status: provider }))(input), (error) => error.status === status && !error.message.includes("private provider content"));
  }
});

test("concurrent requests are rejected instead of spending twice", async () => {
  let finish;
  const generate = create(() => new Promise((resolve) => { finish = resolve; }));
  const pending = generate(input);
  await assert.rejects(generate(input), { status: 429 });
  finish(response());
  await pending;
});

test("timeout is surfaced without automatic retry", async () => {
  let calls = 0;
  const generate = create((_url, { signal }) => new Promise((_, reject) => {
    calls++;
    signal.addEventListener("abort", () => reject(new Error("aborted")));
  }), { timeoutMs: 5 });
  await assert.rejects(generate(input), { status: 504 });
  assert.equal(calls, 1);
});

test("request body reader rejects invalid JSON and oversized chunked payloads", async () => {
  const request = (chunks) => Object.assign(Readable.from(chunks.map((value) => Buffer.from(value))), { headers: {} });
  assert.deepEqual(await readProductContentBody(request(['{"productName":"Rice container"}'])), { productName: "Rice container" });
  await assert.rejects(readProductContentBody(request(["?"])), { status: 400 });
  await assert.rejects(readProductContentBody(request(["a".repeat(13000), "b".repeat(13000)])), { status: 413 });
});


test("rejects blocked, truncated and missing candidate responses; ignores thought parts", async () => {
  await assert.rejects(create(async () => Response.json({ promptFeedback: { blockReason: "SAFETY" } }))(input), { status: 422 });
  await assert.rejects(create(async () => Response.json({ candidates: [{ finishReason: "MAX_TOKENS", content: { parts: [{ text: JSON.stringify(draft) }] } }] }))(input), { status: 502 });
  await assert.rejects(create(async () => Response.json({}))(input), { status: 502 });
  const withThought = { candidates: [{ finishReason: "STOP", content: { parts: [{ thought: true, text: "private thought" }, { text: JSON.stringify(draft) }] } }] };
  assert.deepEqual(await create(async () => Response.json(withThought))(input), draft);
});

test("default model is Flash-Lite; URL-like configuration never reaches provider", async () => {
  const generate = createProductContentGenerator({ apiKey: "test-key", fetchImpl: async (url) => {
    assert.equal(url, `${GEMINI_AI_BASE}/gemini-3.1-flash-lite:generateContent`);
    return response();
  } });
  assert.deepEqual(await generate(input), draft);
  await assert.rejects(create(async () => assert.fail("unexpected provider call"), { model: "gemini-../../private" })(input), { status: 503 });
});
