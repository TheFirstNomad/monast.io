// Extracts the storage object path from a public photo URL of the given bucket.
// Returns null for anything that is not a plain one-folder object in that bucket,
// so a crafted URL can never point the mover at another bucket or a parent path.
export function photoPathFromUrl(url: unknown, bucket: string): string | null {
  if (typeof url !== "string") return null;
  const marker = `/storage/v1/object/public/${bucket}/`;
  const i = url.indexOf(marker);
  if (i < 0) return null;
  let path: string;
  try {
    path = decodeURIComponent(url.slice(i + marker.length).split("?")[0] ?? "");
  } catch {
    return null;
  }
  if (!/^[0-9a-f-]{36}\/[^/\\]+$/i.test(path) || path.includes("..")) return null;
  return path;
}
