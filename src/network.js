import os from 'node:os';

const VIRTUAL = /vethernet|virtualbox|vmware|docker|vpn|tun|tap|utun|wsl|hyper-v|loopback|br-|veth|bridge/i;

/** 列出可用的區網 IPv4，排除內部位址與虛擬網卡。 */
export function pickLanAddresses(ifaces = os.networkInterfaces()) {
  const out = [];
  for (const [name, list] of Object.entries(ifaces)) {
    if (VIRTUAL.test(name)) continue;
    for (const i of list ?? []) {
      const isV4 = i.family === 'IPv4' || i.family === 4;
      if (isV4 && !i.internal) out.push({ name, address: i.address });
    }
  }
  return out;
}
