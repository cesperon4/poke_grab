/** Target PDP path pattern: /p/<slug>/A-<tcin> — slug can be minimal */
export function targetPdpUrl(tcin: string, zipCode?: string): string {
  const base = `https://www.target.com/p/-/A-${encodeURIComponent(tcin)}`;
  if (!zipCode?.trim()) return base;
  const u = new URL(base);
  u.searchParams.set("preselect", zipCode.trim());
  return u.toString();
}

export function walmartPdpUrl(tcin: string): string {
  const base = `https://www.walmart.com/ip/-/${encodeURIComponent(tcin)}`;
  return base;
}
