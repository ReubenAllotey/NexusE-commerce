# Gemini AI product content

The Add/Edit Product editor generates a reviewable draft of Description, Overview,
Features and Perks in one authenticated server request. It never creates or saves
a product automatically. No database migration is required.

## Deployment configuration

1. Open https://aistudio.google.com/apikey and create a dedicated Gemini API key
   for a project on the Free tier. Do not enable billing if you want to avoid
   usage charges. Check the actual project's supported models and rate limits in
   AI Studio.
2. In nexushubgh.com's Hostinger Web app > Environment variables, add:
   - `GEMINI_API_KEY` — the API key, server only
   - `GEMINI_MODEL` — `gemini-3.1-flash-lite` (default if omitted)
3. Save and deploy/restart the Node app. Never put the key in a VITE_ variable,
   Git, a browser-side script, or a screenshot. The server uses only Google's
   Gemini generateContent REST endpoint (API key in a header).
4. Open Add Product as an admin. Enter the name, category and confirmed public
   product facts, click Generate with AI, review the draft, then Apply draft.
   Edit the four fields as needed and Save product separately. Test Edit Product too.

As of 2026-12-25 Google lists Gemini 3.1 Flash-Lite with free-tier input and
output pricing. Actual quota and model availability depend on your project.
See https://ai.google.dev/gemini-api/docs/pricing and
https://ai.google.dev/gemini-api/docs/rate-limits.

**Free-tier privacy:** Google may use inputs and outputs to improve its services;
human reviewers may process them. Only submit public-facing product details.
Do not enter personal, sensitive or confidential information, including private
supplier terms. See https://ai.google.dev/gemini-api/terms.

Each request uses only listing text facts (including existing copy and variation
labels). No image data, prices, stock, orders, customer records or Supabase keys
are sent by the application. When details are insufficient, features/perks may
be empty and existing entries are retained. Review accuracy before publication.
Requests require active admin access, have a 30-second provider timeout, one
candidate and 900-token output limit, strict JSON decoding, no background
generation, and no automatic retry or paid/alternative provider fallback.
An in-process guard prevents overlapping requests in a single server process;
Google project quota limits apply across processes. If exhausted, the editor
remains usable manually. The separate image/supplier AI Product Assistant is
unchanged.

A real Gemini API call requires an active key with model access. Local tests use
mock responses and consume no credits.
