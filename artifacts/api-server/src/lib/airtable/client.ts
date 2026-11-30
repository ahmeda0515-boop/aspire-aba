import type { AirtableRecord } from "./mapping";

/**
 * Read-only Airtable REST client. Portia never writes to Airtable.
 *
 * Configure with Replit Secrets:
 *   AIRTABLE_TOKEN   — personal access token with data.records:read on the base
 *   AIRTABLE_BASE_ID — defaults to the ACCS OPERATIONS base
 */
export const DEFAULT_AIRTABLE_BASE_ID = "app0YZYPaHIYOevVW";

export function airtableConfig(env: NodeJS.ProcessEnv = process.env): { token: string; baseId: string } | null {
  const token = env.AIRTABLE_TOKEN?.trim();
  if (!token) return null;
  return { token, baseId: env.AIRTABLE_BASE_ID?.trim() || DEFAULT_AIRTABLE_BASE_ID };
}

export class AirtableError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
    this.name = "AirtableError";
  }
}

const MAX_PAGES = 100; // 10,000 records per table; far above current volume.

export async function listAllRecords(
  config: { token: string; baseId: string },
  tableId: string,
  fieldIds: readonly string[],
  fetchImpl: typeof fetch = fetch,
): Promise<AirtableRecord[]> {
  const records: AirtableRecord[] = [];
  let offset: string | undefined;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const params = new URLSearchParams({ pageSize: "100", returnFieldsByFieldId: "true" });
    for (const fieldId of fieldIds) params.append("fields[]", fieldId);
    if (offset) params.set("offset", offset);
    const response = await fetchImpl(
      `https://api.airtable.com/v0/${encodeURIComponent(config.baseId)}/${encodeURIComponent(tableId)}?${params}`,
      { headers: { Authorization: `Bearer ${config.token}` } },
    );
    if (!response.ok) {
      // Never echo the response body: it can contain record data.
      const reason = response.status === 401 || response.status === 403
        ? "Airtable rejected the token. Check AIRTABLE_TOKEN and its access to the base."
        : response.status === 404
          ? "Airtable base or table not found. Check AIRTABLE_BASE_ID."
          : `Airtable request failed (${response.status}).`;
      throw new AirtableError(reason, response.status);
    }
    const body = await response.json() as { records?: AirtableRecord[]; offset?: string };
    records.push(...(body.records ?? []).map((record) => ({ id: record.id, fields: record.fields ?? {} })));
    if (!body.offset) return records;
    offset = body.offset;
  }
  throw new AirtableError("Airtable table has more records than the sync reads.", 413);
}
