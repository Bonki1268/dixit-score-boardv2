import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { io as connect } from 'socket.io-client';
import { startServer } from '../src/server.js';
import { PRESETS } from '../src/rules.js';

const open = [];
const track = (x) => (open.push(x), x);
afterEach(async () => { while (open.length) { const x = open.pop(); await (x.close?.() ?? x.disconnect?.()); } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const once = (s, ev) => new Promise((res) => s.once(ev, res));
const ask = (s, ev, p) => new Promise((res) => s.emit(ev, p, res));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'dixit-'));

async function lobby(names = ['S', 'A', 'B', 'C', 'D'], opts = {}) {
  const srv = track(await startServer({ port: 0, ifaces: {}, ...opts }));
  const url = `http://127.0.0.1:${srv.port}`;
  const host = track(connect(url, { forceNew: true }));
  host.emit('hostHello', { key: srv.hostKey });
  const players = {};
  for (const name of names) players[name] = await addPlayer(url, name);
  await sleep(30);
  return { srv, host, players, url };
}
async function addPlayer(url, name) {
  const s = track(connect(url, { forceNew: true }));
  const log = [];
  s.onAny((ev, ...a) => log.push([ev, ...a]));
  s.emit('join', { name });
  const r = await Promise.race([once(s, 'joined'), once(s, 'joinError')]);
  return { s, log, joined: r };
}
const lastState = (p) => [...p.log].reverse().find(([e]) => e === 'state')[1];
const send = (p, card, vote) => ask(p.s, 'submit', { card, vote });
const startVote = async (host) => {
  await ask(host, 'advance', { action: 'start' });
  await ask(host, 'advance', { action: 'cardsRevealed' });
};
const playRound = async (P) => {
  await send(P.S, 1); await send(P.A, 2, 1); await send(P.B, 3, 2); await send(P.C, 4, 1); await send(P.D, 5, 3);
  await sleep(30);
};

describe('主機修正（F11）', () => {
  it('代填：主機代替某人送出，玩家不能代別人填', async () => {
    const { host, players: P } = await lobby();
    await startVote(host);
    expect(await ask(P.A.s, 'submitFor', { playerId: P.B.joined.id, card: 3, vote: 1 })).toMatchObject({ ok: false, error: 'forbidden' });
    expect(await ask(host, 'submitFor', { playerId: P.B.joined.id, card: 3, vote: 1 })).toMatchObject({ ok: true });
    await sleep(30);
    expect(lastState(P.A).game.submitted).toContain(P.B.joined.id);
  });

  it('復原上一回合：分數扣回，回到投票階段', async () => {
    const { host, players: P } = await lobby();
    await startVote(host); await playRound(P);
    expect(lastState(P.S).players.find((p) => p.name === 'S').score).toBe(2);
    expect(await ask(P.S.s, 'undo', {})).toMatchObject({ ok: false, error: 'forbidden' });
    expect(await ask(host, 'undo', {})).toMatchObject({ ok: true });
    await sleep(30);
    expect(lastState(P.S).game.phase).toBe('vote');
    expect(lastState(P.S).players.find((p) => p.name === 'S').score).toBe(0);
    const mine = [...P.A.log].reverse().find(([e]) => e === 'mine')[1];
    expect(mine).toEqual({ card: 2, vote: 1 });
  });

  it('強制結束：只有主機能做，玩家收到 ended 狀態與獲勝者', async () => {
    const { host, players: P } = await lobby();
    await startVote(host); await playRound(P);
    expect(await ask(P.S.s, 'forceEnd', {})).toMatchObject({ ok: false, error: 'forbidden' });
    expect(await ask(host, 'forceEnd', {})).toMatchObject({ ok: true });
    await sleep(30);
    const g = lastState(P.A).game;
    expect(g.phase).toBe('ended');
    expect(g.winners.length).toBeGreaterThan(0);
  });

  it('開新局：只有主機能做，所有人回到大廳且分數歸零', async () => {
    const { host, players: P } = await lobby();
    await startVote(host); await playRound(P);
    expect(await ask(host, 'newGame', {})).toMatchObject({ ok: false, error: 'wrongPhase' });
    await ask(host, 'forceEnd', {});
    expect(await ask(P.S.s, 'newGame', {})).toMatchObject({ ok: false, error: 'forbidden' });
    expect(await ask(host, 'newGame', {})).toMatchObject({ ok: true });
    await sleep(30);
    const st = lastState(P.A);
    expect(st.game.phase).toBe('lobby');
    expect(st.players.every((p) => p.score === 0)).toBe(true);
    expect(await ask(host, 'advance', { action: 'start' })).toMatchObject({ ok: true });
  });

  it('踢人：被踢的人收到 kicked，從名單消失，token 失效', async () => {
    const { host, players: P, url } = await lobby();
    const kicked = once(P.D.s, 'kicked');
    expect(await ask(P.A.s, 'kick', { playerId: P.D.joined.id })).toMatchObject({ ok: false, error: 'forbidden' });
    expect(await ask(host, 'kick', { playerId: P.D.joined.id })).toMatchObject({ ok: true });
    await kicked; await sleep(30);
    expect(lastState(P.S).players.map((p) => p.name)).not.toContain('D');
    const again = track(connect(url, { forceNew: true }));
    again.emit('join', { token: P.D.joined.token });
    expect(await once(again, 'joinError')).toMatchObject({ error: 'badToken' });
  });
});

describe('中途加入與離開（F13）', () => {
  it('遊戲中新玩家加入成為 queued，下一回合開始才參與', async () => {
    const { host, players: P, url } = await lobby();
    await startVote(host);
    const E = await addPlayer(url, 'E');
    expect(E.joined).toMatchObject({ name: 'E' });
    await sleep(30);
    expect(lastState(P.S).players.find((p) => p.name === 'E').status).toBe('queued');
    expect(await send(E, 1, 2)).toMatchObject({ ok: false, error: 'notActive' });
    await playRound(P);
    expect(lastState(P.S).game.phase).toBe('reveal');
    await ask(host, 'advance', { action: 'next' }); await sleep(30);
    expect(lastState(P.S).players.find((p) => p.name === 'E').status).toBe('active');
  });

  it('玩家離開：分數保留、狀態 left，收到 left', async () => {
    const { host, players: P } = await lobby();
    await startVote(host); await playRound(P);
    const left = once(P.A.s, 'left');
    expect(await ask(P.A.s, 'leave', {})).toMatchObject({ ok: true });
    await left; await sleep(30);
    const a = lastState(P.S).players.find((p) => p.name === 'A');
    expect(a).toMatchObject({ status: 'left', score: 2 });
  });

  it('永久離開的人用原姓名回來會被拒絕，主機不會收到接回請求', async () => {
    const { host, players: P, url } = await lobby();
    await startVote(host);
    await ask(P.A.s, 'leave', {}); await sleep(30);
    let asked = false;
    host.on('rejoinRequest', () => { asked = true; });
    const back = track(connect(url, { forceNew: true }));
    back.emit('join', { name: 'A' });
    expect(await once(back, 'joinError')).toMatchObject({ error: 'leftForGood' });
    const byToken = track(connect(url, { forceNew: true }));
    byToken.emit('join', { token: P.A.joined.token });
    expect(await once(byToken, 'joinError')).toMatchObject({ error: 'leftForGood' });
    await sleep(30);
    expect(asked).toBe(false);
  });
});

describe('匯出（F12）', () => {
  it('只有主機能匯出；內容含逐回合分數與規則變更', async () => {
    const { srv, host, players: P, url } = await lobby();
    await startVote(host); await playRound(P);
    expect(await ask(P.A.s, 'export', {})).toMatchObject({ ok: false, error: 'forbidden' });
    const a = track(connect(url, { forceNew: true }));
    await ask(a, 'adminLogin', { code: srv.adminCode });
    await ask(a, 'setRules', { rules: { ...PRESETS.new, targetScore: 25 } });
    const r = await ask(host, 'export', {});
    expect(r.ok).toBe(true);
    const rows = r.tsv.split('\n').map((x) => x.split('\t'));
    expect(rows[0]).toEqual(['回合', '說書人', 'S', 'A', 'B', 'C', 'D', '規則版本']);
    expect(rows[1]).toEqual(['1', 'S', '2', '2', '1', '1', '0', '1']);
    expect(r.tsv).toContain('targetScore: 30 → 25');

  });
});

describe('存檔續玩（F14）', () => {
  it('每回合存檔；重開伺服器後玩家用原 token 接回，分數與階段保留', async () => {
    const dir = tmp();
    const stateFile = path.join(dir, 'room.json');
    const rulesFile = path.join(dir, 'rules.json');
    const a = await lobby(['S', 'A', 'B', 'C', 'D'], { stateFile, rulesFile });
    await startVote(a.host); await playRound(a.players);
    expect(fs.existsSync(stateFile)).toBe(true);
    const tokenA = a.players.A.joined.token;
    await open.splice(0).reduce((p, x) => p.then(() => x.close?.() ?? x.disconnect?.()), Promise.resolve());

    const srv = track(await startServer({ port: 0, ifaces: {}, stateFile, rulesFile }));
    const s = track(connect(`http://127.0.0.1:${srv.port}`, { forceNew: true }));
    const log = []; s.onAny((e, ...x) => log.push([e, ...x]));
    s.emit('join', { token: tokenA });
    const joined = await once(s, 'joined');
    expect(joined.name).toBe('A');
    await sleep(40);
    const st = [...log].reverse().find(([e]) => e === 'state')[1];
    expect(st.game).toMatchObject({ phase: 'reveal', roundNo: 1 });
    expect(st.players.find((p) => p.name === 'A')).toMatchObject({ score: 2, connected: true });
    expect(st.players.find((p) => p.name === 'B').connected).toBe(false);
  });

  it('存檔損毀時當作全新房間，不當機', async () => {
    const dir = tmp(); const stateFile = path.join(dir, 'room.json');
    fs.writeFileSync(stateFile, '{broken');
    const srv = track(await startServer({ port: 0, ifaces: {}, stateFile }));
    expect(srv.room.state().players).toEqual([]);
  });
});
