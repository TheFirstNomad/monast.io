/**
 * Plain query-string handling for the router.
 *
 * TanStack's default serializer treats values as JSON, so a number-like string
 * such as page=2 would be written back as page="2" (with quotes). Pages here
 * read their parameters as plain text, so keep values exactly as typed.
 */
export function parseSearchPlain(search: string): Record<string, string> {
  return Object.fromEntries(new URLSearchParams(search));
}

export function stringifySearchPlain(search: Record<string, unknown>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(search)) {
    if (value === undefined || value === null) continue;
    params.set(key, String(value));
  }
  const query = params.toString();
  return query ? `?${query}` : "";
}
