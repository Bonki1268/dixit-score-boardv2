import { describe, it, expect, beforeEach } from 'vitest';
import { createRoom } from '../src/room.js';
import { createGame } from '../src/game.js';
import { PRESETS } from '../src/rules.js';

let room, game, ids;
function setup(names = ['S', 'A', 'B', 'C', 'D'], rules = PRESETS.new) {
  room = createRoom();
  ids = Object.fromEntries(names.map((n) => [n, room.join(n).player.id]));
  game = createGame({ room, rules });
}
const submit = (n, card, vote) => game.submit(ids[n], { card, vote });
const toVote = () => { game.start(); game.advance('cardsRevealed'); };
const SCORE_BY_NAME = () => Object.fromEntries(room.state().players.map((p) => [p.name, p.score]));

describe('game — 開始', () => {
  it('少於 3 人不能開始', () => {
    setup(['S', 'A']);
    expect(game.start()).toMatchObject({ ok: false, error: 'notEnoughPlayers' });
  });

  it('開始後進入出題階段，第 1 回合、說書人是座位 0', () => {
    setup();
    expect(game.start().ok).toBe(true);
    const s = game.publicState();
    expect(s).toMatchObject({ phase: 'story', roundNo: 1, storytellerId: ids.S });
  });

  it('不能重複開始', () => {
    setup(); game.start();
    expect(game.start()).toMatchObject({ ok: false, error: 'wrongPhase' });
  });
});

describe('game — 階段推進', () => {
  it('story → vote 需要「牌已翻開」', () => {
    setup(); game.start();
    expect(game.advance('reveal')).toMatchObject({ ok: false, error: 'wrongPhase' });
    expect(game.advance('cardsRevealed').ok).toBe(true);
    expect(game.publicState().phase).toBe('vote');
  });
});

describe('game — 送出', () => {
  beforeEach(() => { setup(); toVote(); });

  it('只在投票階段可送出', () => {
    setup(); game.start();
    expect(submit('A', 2, 1)).toMatchObject({ ok: false, error: 'wrongPhase' });
  });

  it('牌號必須是 1–N', () => {
    expect(submit('A', 6, 1)).toMatchObject({ ok: false, error: 'cardOutOfRange' });
    expect(submit('A', 0, 1)).toMatchObject({ ok: false, error: 'cardOutOfRange' });
  });

  it('閒家不能投自己的牌號', () => {
    expect(submit('A', 2, 2)).toMatchObject({ ok: false, error: 'selfVote' });
  });

  it('說書人不投票（帶 vote 會被忽略），只要選牌號就算完成', () => {
    expect(submit('S', 1, 3).ok).toBe(true);
    expect(game.publicState().submitted).toContain(ids.S);
  });

  it('閒家要選牌號與投票才算完成', () => {
    expect(submit('A', 2, undefined)).toMatchObject({ ok: false, error: 'missingVote' });
    expect(submit('A', 2, 1).ok).toBe(true);
  });

  it('送出前可以改（重送覆蓋）', () => {
    submit('A', 2, 1); submit('A', 3, 1);
    expect(game.publicState().submitted).toEqual([ids.A]);
  });

  it('公開狀態只顯示誰已送出，不含牌號或投票', () => {
    submit('A', 2, 1);
    const json = JSON.stringify(game.publicState());
    expect(game.publicState().submitted).toEqual([ids.A]);
    expect(json).not.toContain('cardOf');
    expect(json).not.toContain('voteOf');
  });

  it('個人檢視只回傳自己的選擇', () => {
    submit('A', 2, 1); submit('B', 3, 2);
    expect(game.playerView(ids.A)).toMatchObject({ mine: { card: 2, vote: 1 } });
    expect(JSON.stringify(game.playerView(ids.A))).not.toContain('"card":3');
  });
});

describe('game — 衝突檢查', () => {
  beforeEach(() => { setup(); toVote(); });

  it('牌號重複時回報衝突的兩人，並擋住揭曉', () => {
    submit('S', 1); submit('A', 2, 1); const r = submit('B', 2, 1);
    expect(r.ok).toBe(true);
    expect(r.conflicts).toEqual([{ cardNo: 2, players: [ids.A, ids.B] }]);
    submit('C', 4, 1); submit('D', 5, 1);
    expect(game.reveal({ force: true })).toMatchObject({ ok: false, error: 'conflict' });
  });

  it('其中一人改牌號後衝突解除', () => {
    submit('S', 1); submit('A', 2, 1); submit('B', 2, 1);
    expect(submit('B', 3, 1).conflicts).toEqual([]);
  });
});

describe('game — 揭曉與算分', () => {
  function playPartial() {
    // 規劃書案例：S=1 A=2 B=3 C=4 D=5；A→S、B→A、C→S、D→B
    submit('S', 1); submit('A', 2, 1); submit('B', 3, 2); submit('C', 4, 1); submit('D', 5, 3);
  }
  beforeEach(() => { setup(); toVote(); });

  it('全員送出後自動揭曉並加分', () => {
    playPartial();
    expect(game.publicState().phase).toBe('reveal');
    expect(SCORE_BY_NAME()).toEqual({ S: 2, A: 2, B: 1, C: 1, D: 0 });
  });

  it('揭曉資料包含牌號、投票與得分', () => {
    playPartial();
    const rv = game.publicState().reveal;
    expect(rv.cardOf[ids.A]).toBe(2);
    expect(rv.voteOf[ids.B]).toBe(2);
    expect(rv.gain[ids.S]).toBe(2);
  });

  it('有人沒送出時不會自動揭曉；主機可強制揭曉，未送出者 0 分', () => {
    submit('S', 1); submit('A', 2, 1); submit('B', 3, 2); submit('C', 4, 1);
    expect(game.publicState().phase).toBe('vote');
    expect(game.reveal().ok).toBe(false);
    expect(game.reveal({ force: true }).ok).toBe(true);
    // D 未送出：猜中 2、沒猜中 1 → 說書人 1；A 1+1、B 0+0... B→A 讓 A 得 1
    expect(SCORE_BY_NAME()).toEqual({ S: 1, A: 2, B: 0, C: 1, D: 0 });
  });

  it('強制揭曉時說書人沒選牌號會被擋下', () => {
    submit('A', 2, 1);
    expect(game.reveal({ force: true })).toMatchObject({ ok: false, error: 'storytellerMissing' });
  });

  it('揭曉後不能再送出', () => {
    playPartial();
    expect(submit('A', 2, 1)).toMatchObject({ ok: false, error: 'wrongPhase' });
  });

  it('揭曉後寫入 history，記錄牌號、投票與當時規則版本', () => {
    playPartial();
    const h = game.history();
    expect(h).toHaveLength(1);
    expect(h[0]).toMatchObject({ no: 1, storytellerId: ids.S, rulesVersion: PRESETS.new.version });
    expect(h[0].cardOf[ids.A]).toBe(2);
    expect(h[0].gain[ids.A]).toBe(2);
  });
});

describe('game — 下一回合與結束', () => {
  beforeEach(() => { setup(); toVote(); });
  const playPartial = () => {
    submit('S', 1); submit('A', 2, 1); submit('B', 3, 2); submit('C', 4, 1); submit('D', 5, 3);
  };

  it('下一回合：說書人依座位輪替，選擇清空', () => {
    playPartial();
    expect(game.advance('next').ok).toBe(true);
    const s = game.publicState();
    expect(s).toMatchObject({ phase: 'story', roundNo: 2, storytellerId: ids.A, submitted: [] });
    expect(s.reveal).toBeUndefined();
  });

  it('輪到最後一位後回到座位 0', () => {
    for (let i = 0; i < 5; i++) {
      if (i > 0) game.advance('cardsRevealed');
      const st = game.publicState().storytellerId;
      const names = Object.keys(ids);
      names.forEach((n, idx) => {
        if (ids[n] === st) submit(n, idx + 1);
        else submit(n, idx + 1, ids[n] === ids[names[0]] ? 2 : 1);
      });
      if (i < 4) game.advance('next');
    }
    game.advance('next');
    expect(game.publicState().storytellerId).toBe(ids.S);
  });

  it('有人達到目標分數則結束，並列出獲勝者', () => {
    setup(['S', 'A', 'B'], { ...PRESETS.new, targetScore: 5 });
    toVote();
    room.addScore(ids.A, 5);
    submit('S', 1); submit('A', 2, 1); submit('B', 3, 1);
    expect(game.advance('next').ok).toBe(true);
    expect(game.publicState()).toMatchObject({ phase: 'ended', winners: [ids.A] });
  });

  it('同分並列都是獲勝者', () => {
    setup(['S', 'A', 'B'], { ...PRESETS.new, targetScore: 5 });
    toVote();
    room.addScore(ids.A, 5); room.addScore(ids.B, 4);
    submit('S', 1); submit('A', 2, 1); submit('B', 3, 1); // 兩人都 +1 → 6、5
    game.advance('next');
    expect(game.publicState().winners).toEqual([ids.A]);
    // 並列情境
    setup(['S', 'A', 'B'], { ...PRESETS.new, targetScore: 5 });
    toVote();
    room.addScore(ids.A, 4); room.addScore(ids.B, 4);
    submit('S', 1); submit('A', 2, 1); submit('B', 3, 1);
    game.advance('next');
    expect(game.publicState().winners.sort()).toEqual([ids.A, ids.B].sort());
  });
});
