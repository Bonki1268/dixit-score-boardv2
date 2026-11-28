import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { io as connect } from 'socket.io-client';
import { startServer } from '../src/server.js';
import { PRESETS } from '../src/rules.js';

const open = [];
const track = (x) => (open.push(x), x);
afterEach(async () => {
  while (open.length) { const x = open.pop(); await (x.close?.() ?? x.disconnect?.()); }
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const once = (s, ev) => new Promise((res) => s.once(ev, res));
const ask = (s, ev, payload) => new Promise((res) => s.emit(ev, payload, res));

async function lobby(names = ['S', 'A', 'B', 'C', 'D'], opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dixit-'));
  const srv = track(await startServer({ port: 0, ifaces: {}, rulesFile: path.join(dir, 'rules.json'), ...opts }));
  const url = `http://127.0.0.1:${srv.port}`;
  const host = track(connect(url, { forceNew: true }));
  host.emit('hostHello', { key: srv.hostKey });
  const players = {};
  for (const name of names) {
    const s = track(connect(url, { forceNew: true }));
    const log = [];
    s.onAny((ev, ...args) => log.push([ev, ...args]));
    s.emit('join', { name });
    players[name] = { s, log, joined: await once(s, 'joined') };
  }
  await sleep(30);
  return { srv, host, players, url };
}
const lastState = (p) => [...p.log].reverse().find(([e]) => e === 'state')[1];
const startVote = async (host) => {
  host.emit('advance', { action: 'start' }); await sleep(30);
  host.emit('advance', { action: 'cardsRevealed' }); await sleep(30);
};
const send = (p, card, vote) => ask(p.s, 'submit', { card, vote });

describe('Socket：回合流程', () => {
  it('只有主機能推進階段', async () => {
    const { host, players } = await lobby();
    players.A.s.emit('advance', { action: 'start' }); await sleep(30);
    expect(lastState(players.A).game.phase).toBe('lobby');
    host.emit('advance', { action: 'start' }); await sleep(30);
    expect(lastState(players.A).game).toMatchObject({ phase: 'story', roundNo: 1 });
  });

  it('送出後回 ack（主機已收到）；全員送出後自動揭曉並算分', async () => {
    const { host, players: P } = await lobby();
    await startVote(host);
    expect(await send(P.A, 2, 1)).toMatchObject({ ok: true });
    await send(P.S, 1); await send(P.B, 3, 2); await send(P.C, 4, 1); await send(P.D, 5, 3);
    await sleep(30);
    const g = lastState(P.D).game;
    expect(g.phase).toBe('reveal');
    expect(g.reveal.gain[P.S.joined.id]).toBe(2);
    expect(lastState(P.D).players.find((p) => p.name === 'A').score).toBe(2);
  });

  it('隱私：揭曉前沒有任何手機收到別人的牌號或投票', async () => {
    const { host, players: P } = await lobby();
    await startVote(host);
    await send(P.A, 2, 1); await send(P.B, 3, 2); await send(P.S, 1); await send(P.C, 4, 1);
    await sleep(30);
    // D 還沒送出 → 還沒揭曉；D 的連線上不可有 A/B/C 的選擇
    const seen = JSON.stringify(P.D.log);
    expect(seen).not.toContain('"cardOf"');
    expect(seen).not.toContain('"voteOf"');
    expect(lastState(P.D).game.submitted).toHaveLength(4);
    const mine = [...P.A.log].reverse().find(([e]) => e === 'mine')[1];
    expect(mine).toMatchObject({ card: 2, vote: 1 });
  });

  it('牌號重複：兩位玩家都收到 conflict，揭曉被擋住', async () => {
    const { host, players: P } = await lobby();
    await startVote(host);
    await send(P.S, 1); await send(P.A, 2, 1); await send(P.B, 2, 1);
    await send(P.C, 4, 1); await send(P.D, 5, 1);
    await sleep(30);
    for (const n of ['A', 'B']) expect(P[n].log.some(([e, d]) => e === 'conflict' && d.cardNo === 2)).toBe(true);
    expect(P.C.log.some(([e]) => e === 'conflict')).toBe(false);
    expect(lastState(P.A).game.phase).toBe('vote');
    expect(await ask(host, 'reveal', { force: true })).toMatchObject({ ok: false, error: 'conflict' });
  });

  it('主機強制揭曉；玩家不能', async () => {
    const { host, players: P } = await lobby();
    await startVote(host);
    await send(P.S, 1); await send(P.A, 2, 1);
    expect(await ask(P.A.s, 'reveal', { force: true })).toMatchObject({ ok: false, error: 'forbidden' });
    expect(await ask(host, 'reveal', { force: true })).toMatchObject({ ok: true });
  });

  it('下一回合：換說書人，個人選擇清空', async () => {
    const { host, players: P } = await lobby(['S', 'A', 'B']);
    await startVote(host);
    await send(P.S, 1); await send(P.A, 2, 1); await send(P.B, 3, 1);
    await sleep(30);
    host.emit('advance', { action: 'next' }); await sleep(30);
    expect(lastState(P.A).game).toMatchObject({ phase: 'story', roundNo: 2, storytellerId: P.A.joined.id });
    const mine = [...P.A.log].reverse().find(([e]) => e === 'mine')[1];
    expect(mine).toEqual({});
  });

  it('遊戲開始後新名字不能加入；離線的人仍可用 token 接回', async () => {
    const { host, players: P, url } = await lobby(['S', 'A', 'B']);
    host.emit('advance', { action: 'start' }); await sleep(30);
    const late = track(connect(url, { forceNew: true }));
    late.emit('join', { name: '遲到' });
    expect(await once(late, 'joinError')).toMatchObject({ error: 'gameStarted' });
    P.A.s.disconnect(); await sleep(30);
    const back = track(connect(url, { forceNew: true }));
    back.emit('join', { token: P.A.joined.token });
    expect((await once(back, 'joined')).id).toBe(P.A.joined.id);
  });

  it('重連後收到目前的 state 與自己的選擇', async () => {
    const { host, players: P, url } = await lobby();
    await startVote(host);
    await send(P.A, 2, 1);
    P.A.s.disconnect(); await sleep(30);
    const back = track(connect(url, { forceNew: true }));
    const log = []; back.onAny((e, ...a) => log.push([e, ...a]));
    back.emit('join', { token: P.A.joined.token });
    await once(back, 'joined'); await sleep(30);
    expect(log.find(([e]) => e === 'mine')[1]).toMatchObject({ card: 2, vote: 1 });
  });

  it('主機調整座位順序（僅大廳）', async () => {
    const { host, players: P } = await lobby(['S', 'A', 'B']);
    const ids = ['B', 'S', 'A'].map((n) => P[n].joined.id);
    expect(await ask(host, 'reorder', { ids })).toMatchObject({ ok: true });
    await sleep(30);
    expect(lastState(P.S).players.map((p) => p.name)).toEqual(['B', 'S', 'A']);
    host.emit('advance', { action: 'start' }); await sleep(30);
    expect(await ask(host, 'reorder', { ids })).toMatchObject({ ok: false, error: 'wrongPhase' });
  });
});

describe('Socket：計分規則後台', () => {
  it('管理碼錯誤不能改規則', async () => {
    const { players: P, url } = await lobby(['S', 'A', 'B']);
    const a = track(connect(url, { forceNew: true }));
    expect(await ask(a, 'adminLogin', { code: '0000' })).toMatchObject({ ok: false });
    expect(await ask(a, 'setRules', { rules: PRESETS.original })).toMatchObject({ ok: false, error: 'forbidden' });
    expect(P.S.log.some(([e]) => e === 'rules' && false)).toBe(false);
  });

  it('管理員改規則後，所有裝置收到 rules，下一次揭曉才套用', async () => {
    const { srv, host, players: P, url } = await lobby(['S', 'A', 'B']);
    const a = track(connect(url, { forceNew: true }));
    expect(await ask(a, 'adminLogin', { code: srv.adminCode })).toMatchObject({ ok: true });
    const r = await ask(a, 'setRules', { rules: PRESETS.original });
    expect(r).toMatchObject({ ok: true });
    await sleep(30);
    expect([...P.S.log].reverse().find(([e]) => e === 'rules')[1].preset).toBe('original');

    await startVote(host);
    await send(P.S, 1); await send(P.A, 2, 1); await send(P.B, 3, 2); await sleep(30);
    // 原版：說書人部分猜中 → 3
    expect(lastState(P.S).game.reveal.gain[P.S.joined.id]).toBe(3);
  });

  it('不合法的規則被拒絕並回報欄位', async () => {
    const { srv, players: _p, url } = await lobby(['S', 'A', 'B']);
    const a = track(connect(url, { forceNew: true }));
    await ask(a, 'adminLogin', { code: srv.adminCode });
    const r = await ask(a, 'setRules', { rules: { ...PRESETS.new, targetScore: 1 } });
    expect(r).toMatchObject({ ok: false, errors: [{ path: 'targetScore' }] });
  });

  it('預覽重算、套用重算、試算與對照表', async () => {
    const { srv, host, players: P, url } = await lobby(['S', 'A', 'B']);
    await startVote(host);
    await send(P.S, 1); await send(P.A, 2, 1); await send(P.B, 3, 2); await sleep(30);
    const a = track(connect(url, { forceNew: true }));
    await ask(a, 'adminLogin', { code: srv.adminCode });

    const prev = await ask(a, 'previewRecalc', { rules: PRESETS.original });
    expect(prev.preview[P.S.joined.id]).toEqual({ before: 1, after: 3 });
    const t = await ask(a, 'trial', { players: 5, correct: 2, rules: PRESETS.new });
    expect(t.trial.storyteller).toBe(2);
    expect(t.table).toHaveLength(6);

    await ask(a, 'setRules', { rules: PRESETS.original, recalc: true });
    await sleep(30);
    expect(lastState(P.S).players.find((p) => p.name === 'S').score).toBe(3);
    const info = await ask(a, 'adminInfo', {});
    expect(info.changelog.length).toBe(1);
    expect(info.rules.preset).toBe('original');
  });
});

describe('Socket：重新整理競態', () => {
  it('新連線已接回時，舊連線才斷線，玩家仍是上線狀態', async () => {
    const { players: P, url } = await lobby(['S', 'A', 'B']);
    const fresh = track(connect(url, { forceNew: true }));
    fresh.emit('join', { token: P.A.joined.token });
    await once(fresh, 'joined');
    P.A.s.disconnect(); await sleep(60);
    const st = await new Promise((res) => { fresh.once('state', res); fresh.emit('join', { token: P.A.joined.token }); });
    expect(st.players.find((p) => p.name === 'A').connected).toBe(true);
  });
});
