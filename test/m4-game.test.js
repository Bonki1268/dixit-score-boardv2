import { describe, it, expect } from 'vitest';
import { createRoom } from '../src/room.js';
import { createGame } from '../src/game.js';
import { PRESETS } from '../src/rules.js';

function setup(names = ['S', 'A', 'B', 'C', 'D'], rules = PRESETS.new) {
  const room = createRoom();
  const ids = Object.fromEntries(names.map((n) => [n, room.join(n).player.id]));
  const game = createGame({ room, rules });
  const sub = (n, card, vote) => game.submit(ids[n], { card, vote });
  const scores = () => Object.fromEntries(room.state().players.map((p) => [p.name, p.score]));
  const play5 = () => { sub('S', 1); sub('A', 2, 1); sub('B', 3, 2); sub('C', 4, 1); sub('D', 5, 3); };
  return { room, ids, game, sub, scores, play5 };
}
const toVote = (g) => { g.start(); g.advance('cardsRevealed'); };

describe('復原上一回合（F11）', () => {
  it('揭曉後復原：扣回分數、回到投票階段、選擇保留', () => {
    const { game, ids, scores, play5 } = setup();
    toVote(game); play5();
    expect(scores().S).toBe(2);
    expect(game.undo().ok).toBe(true);
    expect(scores()).toEqual({ S: 0, A: 0, B: 0, C: 0, D: 0 });
    expect(game.history()).toHaveLength(0);
    expect(game.publicState()).toMatchObject({ phase: 'vote' });
    expect(game.publicState().submitted).toHaveLength(5);
    expect(game.playerView(ids.A).mine).toEqual({ card: 2, vote: 1 });
  });

  it('改一個人的投票後可以重新揭曉，得到更正後的分數', () => {
    const { game, scores, sub, play5 } = setup();
    toVote(game); play5(); game.undo();
    sub('D', 5, 1); // D 改投說書人 → 猜中 3、沒猜中 1
    expect(scores().S).toBe(1); // min(3,1)
  });

  it('不在揭曉階段不能復原', () => {
    const { game } = setup();
    toVote(game);
    expect(game.undo()).toMatchObject({ ok: false, error: 'nothingToUndo' });
  });

  it('遊戲結束後也能復原，取消獲勝', () => {
    const { game, room, ids, play5 } = setup(['S', 'A', 'B', 'C', 'D'], { ...PRESETS.new, targetScore: 5 });
    toVote(game); room.addScore(ids.A, 4); play5();
    game.advance('next');
    expect(game.publicState().phase).toBe('ended');
    expect(game.undo().ok).toBe(true);
    expect(game.publicState()).toMatchObject({ phase: 'vote' });
    expect(game.publicState().winners).toBeUndefined();
  });
});

describe('中途加入與離開（F13）', () => {
  it('遊戲中加入的人不參與本回合，下一回合才加入', () => {
    const { game, room, sub, play5 } = setup();
    toVote(game);
    const late = room.join('E').player;
    expect(game.submit(late.id, { card: 1, vote: 2 })).toMatchObject({ ok: false, error: 'notActive' });
    play5(); // 5 人全送出就自動揭曉（E 不算）
    expect(game.publicState().phase).toBe('reveal');
    game.advance('next');
    expect(room.state().players.find((p) => p.name === 'E').status).toBe('active');
    game.advance('cardsRevealed');
    expect(sub('A', 6, 1).ok).toBe(true); // N 變成 6
  });

  it('說書人輪替依座位：新玩家排在最後', () => {
    const { game, room, ids, play5 } = setup(['S', 'A', 'B']);
    toVote(game);
    const e = room.join('E').player;
    game.submit(ids.S, { card: 1 }); game.submit(ids.A, { card: 2, vote: 1 }); game.submit(ids.B, { card: 3, vote: 1 });
    game.advance('next'); expect(game.publicState().storytellerId).toBe(ids.A);
    game.advance('cardsRevealed');
    game.submit(ids.S, { card: 1, vote: 2 }); game.submit(ids.A, { card: 2 }); game.submit(ids.B, { card: 3, vote: 2 });
    game.submit(e.id, { card: 4, vote: 2 });
    game.advance('next'); expect(game.publicState().storytellerId).toBe(ids.B);
    void play5;
  });

  it('玩家離開：分數保留，之後的回合不再包含他，輪替跳過', () => {
    const { game, room, ids, scores, sub, play5 } = setup();
    toVote(game); play5(); // A 得 2 分
    expect(game.leave(ids.A).ok).toBe(true);
    expect(scores().A).toBe(2);
    game.advance('next'); // 說書人本來輪到 A，現在改 B
    expect(game.publicState().storytellerId).toBe(ids.B);
    game.advance('cardsRevealed');
    expect(sub('A', 1, 2)).toMatchObject({ ok: false, error: 'notActive' });
    expect(room.state().players.find((p) => p.name === 'A').status).toBe('left');
  });

  it('投票階段有人離開：已送出的選擇全部清空（人數變了牌號要重選）', () => {
    const { game, ids, sub } = setup();
    toVote(game);
    sub('S', 1); sub('A', 2, 1); sub('B', 3, 1);
    game.leave(ids.D);
    expect(game.publicState().submitted).toEqual([]);
    expect(game.publicState().phase).toBe('vote');
  });

  it('說書人在出題或投票階段離開：換下一位說書人，回合重來', () => {
    const { game, ids, sub } = setup();
    toVote(game); sub('S', 1);
    game.leave(ids.S);
    expect(game.publicState()).toMatchObject({ phase: 'story', roundNo: 1, storytellerId: ids.A, submitted: [] });
  });

  it('只剩 3 人時不能再踢人或離開', () => {
    const { game, ids } = setup(['S', 'A', 'B']);
    toVote(game);
    expect(game.leave(ids.A)).toMatchObject({ ok: false, error: 'tooFewPlayers' });
    expect(game.kick(ids.A)).toMatchObject({ ok: false, error: 'tooFewPlayers' });
  });
});

describe('踢出玩家（F11）', () => {
  it('大廳踢人：直接移除', () => {
    const { game, room, ids } = setup();
    expect(game.kick(ids.B).ok).toBe(true);
    expect(room.state().players.map((p) => p.name)).toEqual(['S', 'A', 'C', 'D']);
  });

  it('遊戲中踢人：從名單移除，行為同離開', () => {
    const { game, room, ids } = setup();
    toVote(game);
    expect(game.kick(ids.D).ok).toBe(true);
    expect(room.state().players.map((p) => p.name)).toEqual(['S', 'A', 'B', 'C']);
  });
});

describe('存檔還原（F14）', () => {
  it('snapshot → 還原後可繼續同一回合', () => {
    const a = setup();
    toVote(a.game);
    a.sub('S', 1); a.sub('A', 2, 1);
    const roomSnap = JSON.parse(JSON.stringify(a.room.snapshot()));
    const gameSnap = JSON.parse(JSON.stringify(a.game.snapshot()));

    const room = createRoom({ snapshot: roomSnap });
    const game = createGame({ room, rules: PRESETS.new, snapshot: gameSnap });
    expect(game.publicState()).toMatchObject({ phase: 'vote', roundNo: 1 });
    expect(game.publicState().submitted).toEqual([a.ids.S, a.ids.A]);
    game.submit(a.ids.B, { card: 3, vote: 2 }); game.submit(a.ids.C, { card: 4, vote: 1 }); game.submit(a.ids.D, { card: 5, vote: 3 });
    expect(game.publicState().phase).toBe('reveal');
    expect(Object.fromEntries(room.state().players.map((p) => [p.name, p.score]))).toEqual({ S: 2, A: 2, B: 1, C: 1, D: 0 });
  });

  it('揭曉後的存檔保留 history 與揭曉畫面', () => {
    const a = setup();
    toVote(a.game); a.play5();
    const room = createRoom({ snapshot: JSON.parse(JSON.stringify(a.room.snapshot())) });
    const game = createGame({ room, rules: PRESETS.new, snapshot: JSON.parse(JSON.stringify(a.game.snapshot())) });
    expect(game.history()).toHaveLength(1);
    expect(game.publicState().reveal.gain[a.ids.S]).toBe(2);
    expect(game.undo().ok).toBe(true);
  });
});

describe('強制結束（F12）', () => {
  it('投票中強制結束：本回合不計分，分數最高者獲勝', () => {
    const { game, scores, sub, play5 } = setup();
    toVote(game); play5(); game.advance('next'); // 第 1 回合 S=2,A=…
    const before = scores();
    game.advance('cardsRevealed'); sub('A', 1); // 第 2 回合進行到一半
    expect(game.forceEnd()).toMatchObject({ ok: true });
    expect(scores()).toEqual(before);
    const s = game.publicState();
    expect(s.phase).toBe('ended');
    const top = Math.max(...Object.values(before));
    expect(s.winners).toHaveLength(Object.values(before).filter((v) => v === top).length);
  });

  it('說書階段、揭曉階段都能強制結束；大廳與已結束不行', () => {
    const a = setup(); expect(a.game.forceEnd()).toMatchObject({ ok: false, error: 'wrongPhase' });
    a.game.start(); expect(a.game.forceEnd().ok).toBe(true);
    expect(a.game.forceEnd()).toMatchObject({ ok: false, error: 'wrongPhase' });
    const b = setup(); toVote(b.game); b.play5();
    expect(b.game.forceEnd().ok).toBe(true);
    expect(b.game.publicState().phase).toBe('ended');
  });

  it('在揭曉階段強制結束後仍可復原最後一回合', () => {
    const { game, scores, play5 } = setup();
    toVote(game); play5(); game.forceEnd();
    expect(game.undo().ok).toBe(true);
    expect(scores().S).toBe(0);
    expect(game.publicState().phase).toBe('vote');
  });
});

describe('開新的一局（F13）', () => {
  it('結束後開新局：回到大廳、分數歸零、紀錄清空、玩家留下、已離開的移除', () => {
    const { room, ids, game, play5 } = setup();
    toVote(game); play5(); game.advance('next');
    game.leave(ids.D);
    game.forceEnd();
    expect(game.newGame()).toMatchObject({ ok: true });
    expect(game.publicState()).toMatchObject({ phase: 'lobby', roundNo: 0 });
    expect(game.history()).toHaveLength(0);
    const ps = room.state().players;
    expect(ps.map((p) => p.name)).toEqual(['S', 'A', 'B', 'C']);
    expect(ps.every((p) => p.score === 0 && p.status === 'active')).toBe(true);
    expect(ps.map((p) => p.seat)).toEqual([0, 1, 2, 3]);
    expect(room.state().room.phase).toBe('lobby');
  });

  it('新局可以重新開始並正常進行；排隊中的人直接變成正式玩家', () => {
    const { room, game, sub, play5 } = setup(['S', 'A', 'B', 'C']);
    game.start(); game.advance('cardsRevealed');
    const late = room.join('Late').player; // 遊戲中加入 → queued
    game.forceEnd(); game.newGame();
    expect(room.state().players.find((p) => p.id === late.id).status).toBe('active');
    expect(game.start().ok).toBe(true);
    expect(game.publicState().roundNo).toBe(1);
  });

  it('只有「已結束」才能開新局', () => {
    const { game } = setup();
    expect(game.newGame()).toMatchObject({ ok: false, error: 'wrongPhase' });
    game.start();
    expect(game.newGame()).toMatchObject({ ok: false, error: 'wrongPhase' });
  });
});
