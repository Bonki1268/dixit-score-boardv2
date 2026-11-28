import { describe, it, expect } from 'vitest';
import { pickLanAddresses } from '../src/network.js';

const v4 = (address, internal = false) => ({ family: 'IPv4', address, internal });

describe('pickLanAddresses', () => {
  it('排除 127.0.0.1、IPv6 與虛擬網卡', () => {
    const ifaces = {
      lo0: [v4('127.0.0.1', true)],
      'Wi-Fi': [v4('192.168.1.23'), { family: 'IPv6', address: 'fe80::1', internal: false }],
      'vEthernet (WSL)': [v4('172.20.0.1')],
      'VirtualBox Host-Only': [v4('192.168.56.1')],
      docker0: [v4('172.17.0.1')],
      'VPN Tunnel': [v4('10.8.0.2')],
    };
    expect(pickLanAddresses(ifaces)).toEqual([{ name: 'Wi-Fi', address: '192.168.1.23' }]);
  });

  it('多個合格網卡全部回傳；family 為數字 4 也算 IPv4', () => {
    const ifaces = { en0: [{ family: 4, address: '192.168.0.5', internal: false }], en1: [v4('10.0.0.8')] };
    expect(pickLanAddresses(ifaces)).toHaveLength(2);
  });

  it('沒有網卡時回傳空陣列', () => {
    expect(pickLanAddresses({})).toEqual([]);
  });
});
