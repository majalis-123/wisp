export function isAllowedOrigin(origin: string | null, allowed: string): boolean {
  if (!origin) return true;
  const list = allowed.split(",").map((s) => s.trim());
  return list.includes(origin);
}
