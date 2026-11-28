import { describe, it, expect, afterEach } from 'vitest';
import { io as connect } from 'socket.io-client';
import { startServer } from '../src/server.js';

const open = [];
const track = (x) => (open.push(x), x);
afterEach(async () => { while (open.length) { const x = open.pop(); await (x.close?.() ?? x.disconnect?.()); } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const once = (s, ev) => new Promise((res) => s.once(ev, res));
const ask = (s, ev, p) => new Promise((res) => s.emit(ev, p, res));

describe('M3 完成標準：連玩 3 回合，分數與手算一致', () => {
  it('4 人 3 回合（新版規則）', async () => {
    const srv = track(await startServer({ port: 0, ifaces: {} }));
    const url = `http://127.0.0.1:${srv.port}`;
    const host = track(connect(url, { forceNew: true }));
    host.emit('hostHello', { key: srv.hostKey });
    const P = {};
    for (const name of ['S', 'A', 'B', 'C']) {
      const s = track(connect(url, { forceNew: true }));
      s.emit('join', { name });
      P[name] = { s, ...(await once(s, 'joined')) };
    }
    let latest;
    host.on('state', (st) => (latest = st));
    const scores = () => Object.fromEntries(latest.players.map((p) => [p.name, p.score]));
    const card = { S: 1, A: 2, B: 3, C: 4 }; // 每回合牌號固定依座位

    const play = async (votes) => {
      await ask(host, 'advance', { action: 'cardsRevealed' });
      for (const [n, v] of Object.entries(votes)) await ask(P[n].s, 'submit', { card: card[n], vote: v });
      await sleep(40);
      expect(latest.game.phase).toBe('reveal');
    };

    await ask(host, 'advance', { action: 'start' });
    // 回合 1：說書人 S。A→S、B→S、C→A。 手算：S1 A2 B1 C0
    await play({ S: undefined, A: 1, B: 1, C: 2 });
    expect(scores()).toEqual({ S: 1, A: 2, B: 1, C: 0 });

    await ask(host, 'advance', { action: 'next' });
    // 回合 2：說書人 A。S→A、B→S、C→B。 手算：本回合 A1 S2 B1 C0 → 累計 S3 A3 B2 C0
    await play({ A: undefined, S: 2, B: 1, C: 3 });
    expect(scores()).toEqual({ S: 3, A: 3, B: 2, C: 0 });

    await ask(host, 'advance', { action: 'next' });
    // 回合 3：說書人 B。S→B、A→B、C→S。 手算：本回合 B1 S2 A1 C0 → 累計 S5 A4 B3 C0
    await play({ B: undefined, S: 3, A: 3, C: 1 });
    expect(scores()).toEqual({ S: 5, A: 4, B: 3, C: 0 });
    expect(latest.game.roundNo).toBe(3);
  });
});
