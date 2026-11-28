import { describe, it, expect } from 'vitest';
import { createRoom } from '../src/room.js';

describe('room — 加入', () => {
  it('加入後取得 id 與 token，座位依加入順序', () => {
    const room = createRoom();
    const a = room.join('小明');
    const b = room.join('小華');
    expect(a.ok).toBe(true);
    expect(a.player).toMatchObject({ name: '小明', seat: 0, score: 0, connected: true });
    expect(a.player.token).toBeTruthy();
    expect(a.player.id).not.toBe(b.player.id);
    expect(b.player.seat).toBe(1);
  });

  it('姓名會去除前後空白；空白或超過 12 字會被拒絕', () => {
    const room = createRoom();
    expect(room.join('  小明 ').player.name).toBe('小明');
    expect(room.join('   ')).toMatchObject({ ok: false, error: 'invalidName' });
    expect(room.join('一二三四五六七八九十一二三')).toMatchObject({ ok: false, error: 'invalidName' });
    expect(room.join('一二三四五六七八九十一二').ok).toBe(true);
  });

  it('姓名不可重複（上線中的人）', () => {
    const room = createRoom();
    room.join('小明');
    expect(room.join('小明')).toMatchObject({ ok: false, error: 'nameTaken' });
  });
});

describe('room — 重連', () => {
  it('用 token 接回同一個玩家與分數', () => {
    const room = createRoom();
    const { player } = room.join('小明');
    player.score = 7;
    room.setConnected(player.id, false);
    const r = room.rejoinByToken(player.token);
    expect(r.ok).toBe(true);
    expect(r.player).toMatchObject({ id: player.id, score: 7, connected: true });
  });

  it('無效的 token 被拒絕', () => {
    expect(createRoom().rejoinByToken('nope')).toMatchObject({ ok: false, error: 'badToken' });
  });

  it('同名且該玩家離線：回報需要主機確認；上線中則是 nameTaken', () => {
    const room = createRoom();
    const { player } = room.join('小明');
    room.setConnected(player.id, false);
    expect(room.join('小明')).toMatchObject({ ok: false, error: 'needsApproval', playerId: player.id });
    room.setConnected(player.id, true);
    expect(room.join('小明')).toMatchObject({ ok: false, error: 'nameTaken' });
  });

  it('主機確認後換發新 token 並接回', () => {
    const room = createRoom();
    const { player } = room.join('小明');
    const oldToken = player.token;
    room.setConnected(player.id, false);
    const r = room.claim(player.id);
    expect(r.ok).toBe(true);
    expect(r.player.token).not.toBe(oldToken);
    expect(r.player.connected).toBe(true);
    expect(room.rejoinByToken(oldToken).ok).toBe(false); // 舊 token 失效
  });
});

describe('room — 狀態輸出', () => {
  it('state 不含 token', () => {
    const room = createRoom({ code: '7K3P' });
    room.join('小明');
    const s = room.state();
    expect(s.room).toMatchObject({ code: '7K3P', phase: 'lobby' });
    expect(s.players).toEqual([{ id: expect.any(String), name: '小明', seat: 0, score: 0, connected: true, status: 'active' }]);
    expect(JSON.stringify(s)).not.toContain('token');
  });

  it('玩家依座位排序', () => {
    const room = createRoom();
    room.join('A'); room.join('B'); room.join('C');
    expect(room.state().players.map((p) => p.name)).toEqual(['A', 'B', 'C']);
  });
});

describe('room — 座位順序（F3）', () => {
  it('reorder 依 id 重排座位', () => {
    const room = createRoom();
    const a = room.join('A').player.id, b = room.join('B').player.id, c = room.join('C').player.id;
    expect(room.reorder([c, a, b]).ok).toBe(true);
    expect(room.state().players.map((p) => p.name)).toEqual(['C', 'A', 'B']);
    expect(room.state().players.map((p) => p.seat)).toEqual([0, 1, 2]);
  });

  it('名單不完整或重複時被拒絕', () => {
    const room = createRoom();
    const a = room.join('A').player.id; room.join('B');
    expect(room.reorder([a])).toMatchObject({ ok: false, error: 'badOrder' });
    expect(room.reorder([a, a])).toMatchObject({ ok: false, error: 'badOrder' });
  });
});
