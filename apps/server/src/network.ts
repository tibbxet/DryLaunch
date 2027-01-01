import os from 'node:os';

export interface LanAddress { name: string; address: string }

const VIRTUAL_IFACE = /^(lo|docker|br-|veth|virbr|vmnet|vboxnet|tun|tap|tailscale|zt|wg|utun|podman|cni|flannel|kube)/i;

function isPrivateV4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  if (parts[0] === 10) return true;
  if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
  if (parts[0] === 192 && parts[1] === 168) return true;
  return false;
}

function scoreIface(name: string, address: string): number {
  let score = 0;
  if (isPrivateV4(address)) score += 50;
  else if (/^169\.254\./.test(address)) score -= 40; // link-local, usually not routable
  if (!VIRTUAL_IFACE.test(name)) score += 30;
  if (/^(en|eth|wl)/i.test(name)) score += 20;
  return score;
}

/** Non-internal IPv4 addresses of this machine, preferred first. */
export function lanAddresses(): LanAddress[] {
  const out: LanAddress[] = [];
  const ifaces = os.networkInterfaces();
  for (const [name, entries] of Object.entries(ifaces)) {
    for (const entry of entries ?? []) {
      if (entry.family !== 'IPv4' || entry.internal) continue;
      out.push({ name, address: entry.address });
    }
  }
  return out
    .map((item, index) => ({ item, index, score: scoreIface(item.name, item.address) }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map(x => x.item);
}

/** Best LAN IPv4 address to advertise in URLs, or null when only loopback is available. */
export function preferredLanAddress(): string | null {
  return lanAddresses()[0]?.address ?? null;
}
