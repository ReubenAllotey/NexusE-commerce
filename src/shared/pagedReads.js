// Read all pages when the UI needs a complete dataset, rather than silently
// accepting PostgREST's default row cap. Supply a deterministic query order.
export async function readAllPages(buildQuery, { pageSize = 200 } = {}) {
  const rows = [];
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await buildQuery().range(offset, offset + pageSize - 1);
    if (error) throw error;
    const page = Array.isArray(data) ? data : [];
    rows.push(...page);
    if (page.length < pageSize) return rows;
  }
}

// Bound the URL length and sequentially process ID sets.
export async function readByIds(ids, buildQuery, { chunkSize = 75, pageSize = 200 } = {}) {
  const unique = [...new Set(ids.filter(Boolean))];
  const rows = [];
  for (let offset = 0; offset < unique.length; offset += chunkSize) {
    const chunk = unique.slice(offset, offset + chunkSize);
    rows.push(...await readAllPages(() => buildQuery(chunk), { pageSize }));
  }
  return rows;
}
