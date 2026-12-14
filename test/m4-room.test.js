import { describe, it, expect } from 'vitest';
import { createRoom } from '../src/room.js';

const names = (room) => room.state().players.map((p) => p.name);
const find = (room, n) => room.state().players.find((p) => p.name === n);

describe('room — 中途加入與離開（F13）', () => {
  it('大廳加入的人是 active；遊戲中加入的是 queued，座位排在最後', () => {
    const room = createRoom();
    room.join('A'); room.join('B');
    room.setPhase('story');
    room.join('C');
    expect(find(room, 'A').status).toBe('active');
    expect(find(room, 'C')).toMatchObject({ status: 'queued', seat: 2 });
  });

  it('activateQueued 讓排隊的人加入', () => {
    const room = createRoom();
    room.join('A'); room.setPhase('vote'); room.join('B');
    room.activateQueued();
    expect(find(room, 'B').status).toBe('active');
  });

  it('遊戲中離開：標為 left、離線，分數保留，名字仍佔用且不能用姓名接回', () => {
    const room = createRoom();
    const a = room.join('A').player; room.join('B');
    room.setPhase('story'); room.addScore(a.id, 7);
    expect(room.leave(a.id).ok).toBe(true);
    expect(find(room, 'A')).toMatchObject({ status: 'left', score: 7, connected: false });
    expect(room.join('A')).toMatchObject({ ok: false, error: 'leftForGood' });
  });

  it('永久離開的人不能再接回：主機同意或舊 token 都不行', () => {
    const room = createRoom();
    const a = room.join('A').player; room.join('B');
    room.setPhase('story');
    room.leave(a.id);
    expect(room.claim(a.id)).toMatchObject({ ok: false, error: 'leftForGood' });
    expect(room.rejoinByToken(a.token)).toMatchObject({ ok: false, error: 'leftForGood' });
    expect(find(room, 'A')).toMatchObject({ status: 'left', connected: false });
  });

  it('開新局後，離開的人的名字可以重新加入', () => {
    const room = createRoom();
    const a = room.join('A').player; room.join('B');
    room.setPhase('ended'); room.leave(a.id);
    room.resetForNewGame();
    expect(room.join('A')).toMatchObject({ ok: true, player: { status: 'active', score: 0 } });
  });

  it('大廳時離開＝直接移除，座位重新編號', () => {
    const room = createRoom();
    room.join('A'); const b = room.join('B').player; room.join('C');
    room.leave(b.id);
    expect(names(room)).toEqual(['A', 'C']);
    expect(room.state().players.map((p) => p.seat)).toEqual([0, 1]);
  });
});

describe('room — 踢出（F11）', () => {
  it('remove 刪除玩家，姓名可重新使用，舊 token 失效', () => {
    const room = createRoom();
    const a = room.join('A').player;
    expect(room.remove(a.id).ok).toBe(true);
    expect(room.rejoinByToken(a.token).ok).toBe(false);
    expect(room.join('A').ok).toBe(true);
  });

  it('遊戲中踢人不重新編號座位', () => {
    const room = createRoom();
    room.join('A'); const b = room.join('B').player; room.join('C');
    room.setPhase('story');
    room.remove(b.id);
    expect(room.state().players.map((p) => p.seat)).toEqual([0, 2]);
  });

  it('找不到玩家回 notFound', () => {
    expect(createRoom().remove('x')).toMatchObject({ ok: false, error: 'notFound' });
  });
});

describe('room — 快照（F14）', () => {
  it('snapshot 還原後保留玩家、token、分數與房號，且全部離線', () => {
    const room = createRoom({ code: 'ABCD' });
    const a = room.join('A').player; room.addScore(a.id, 5);
    const copy = createRoom({ snapshot: JSON.parse(JSON.stringify(room.snapshot())) });
    expect(copy.state().room.code).toBe('ABCD');
    expect(copy.state().players[0]).toMatchObject({ name: 'A', score: 5, connected: false });
    expect(copy.rejoinByToken(a.token)).toMatchObject({ ok: true });
  });
});
