import { describe, it, expect } from 'vitest';
import { score } from '../src/score.js';
import { PRESETS } from '../src/rules.js';

const NEW = PRESETS.new;
const ORIGINAL = PRESETS.original;

// 建立一回合：cards = { 玩家: 牌號 }, votes = { 閒家: 投幾號 }
const round = (storytellerId, cards, votes) => ({
  storytellerId,
  cardOf: cards,
  voteOf: votes,
});

describe('score — 新版規則（規劃書驗收案例）', () => {
  it('5 人，部分猜中：S 2、A 2、B 1、C 1、D 0', () => {
    // 牌號：S=1 A=2 B=3 C=4 D=5；A→S(1)、B→A(2)、C→S(1)、D→B(3)
    const r = round('S', { S: 1, A: 2, B: 3, C: 4, D: 5 }, { A: 1, B: 2, C: 1, D: 3 });
    expect(score(r, NEW)).toEqual({ S: 2, A: 2, B: 1, C: 1, D: 0 });
  });

  it('3 人，全部沒猜中：S 0、A 1、B 1', () => {
    const r = round('S', { S: 1, A: 2, B: 3 }, { A: 3, B: 2 });
    expect(score(r, NEW)).toEqual({ S: 0, A: 1, B: 1 });
  });

  it('3 人，全部猜中：S 0、A 1、B 1', () => {
    const r = round('S', { S: 1, A: 2, B: 3 }, { A: 1, B: 1 });
    expect(score(r, NEW)).toEqual({ S: 0, A: 1, B: 1 });
  });

  it('回傳每位玩家的分數，包含 0 分的人', () => {
    const r = round('S', { S: 1, A: 2, B: 3, C: 4 }, { A: 1, B: 1, C: 1 });
    expect(Object.keys(score(r, NEW)).sort()).toEqual(['A', 'B', 'C', 'S']);
  });
});

describe('score — 原版 Dixit 規則', () => {
  it('部分猜中：說書人固定 3 分、猜中者 +3', () => {
    // A→S、B→A、C→S、D→B
    const r = round('S', { S: 1, A: 2, B: 3, C: 4, D: 5 }, { A: 1, B: 2, C: 1, D: 3 });
    // S 3；A 3(猜中)+1(被B投)=4；B 0+1(被D投)=1；C 3；D 0
    expect(score(r, ORIGINAL)).toEqual({ S: 3, A: 4, B: 1, C: 3, D: 0 });
  });

  it('全部猜中：說書人 0、其他人各 +2', () => {
    const r = round('S', { S: 1, A: 2, B: 3 }, { A: 1, B: 1 });
    expect(score(r, ORIGINAL)).toEqual({ S: 0, A: 2, B: 2 });
  });

  it('全部沒猜中：說書人 0、其他人各 +2，再加上被投的混淆分', () => {
    const r = round('S', { S: 1, A: 2, B: 3 }, { A: 3, B: 2 });
    expect(score(r, ORIGINAL)).toEqual({ S: 0, A: 3, B: 3 });
  });
});

describe('score — 規則可調整', () => {
  it('說書人倍率：依猜中人數 × 2', () => {
    const rules = { ...NEW, storyteller: { ...NEW.storyteller, multiplier: 2 } };
    const r = round('S', { S: 1, A: 2, B: 3, C: 4, D: 5 }, { A: 1, B: 2, C: 1, D: 3 });
    expect(score(r, rules).S).toBe(4);
  });

  it('說書人全猜中或全沒猜中時得 allOrNone 指定的分數', () => {
    const rules = { ...NEW, storyteller: { ...NEW.storyteller, allOrNone: 1 } };
    const r = round('S', { S: 1, A: 2, B: 3 }, { A: 1, B: 1 });
    expect(score(r, rules).S).toBe(1);
  });

  it('猜中的閒家得分可調整', () => {
    const rules = { ...NEW, guesser: { ...NEW.guesser, correct: 2 } };
    const r = round('S', { S: 1, A: 2, B: 3, C: 4 }, { A: 1, B: 3, C: 3 });
    expect(score(r, rules).A).toBe(2);
  });

  it('混淆卡每票分數可調整', () => {
    const rules = { ...NEW, decoy: { ...NEW.decoy, perVote: 2 } };
    const r = round('S', { S: 1, A: 2, B: 3, C: 4 }, { A: 3, B: 1, C: 3 });
    expect(score(r, rules).B).toBe(1 + 2 * 2); // 猜中 1 + 被投 2 票 × 2
  });

  it('混淆卡加分上限：人數達門檻才套用', () => {
    const cards = { S: 1, A: 2, B: 3, C: 4, D: 5 };
    const votes = { A: 3, B: 1, C: 3, D: 3 }; // B 的牌被投 3 票
    const capped = { ...NEW, decoy: { perVote: 1, cap: 2, capFromPlayers: 5 } };
    expect(score(round('S', cards, votes), capped).B).toBe(1 + 2); // 猜中 1 + 混淆上限 2

    const notYet = { ...NEW, decoy: { perVote: 1, cap: 2, capFromPlayers: 6 } };
    expect(score(round('S', cards, votes), notYet).B).toBe(1 + 3); // 人數不到門檻，不套用
  });

  it('capFromPlayers 為 null 時有上限就一律套用', () => {
    const rules = { ...NEW, decoy: { perVote: 1, cap: 1, capFromPlayers: null } };
    const r = round('S', { S: 1, A: 2, B: 3, C: 4 }, { A: 3, B: 1, C: 3 });
    expect(score(r, rules).B).toBe(1 + 1);
  });

  it('不改動傳入的 round 與 rules', () => {
    const r = round('S', { S: 1, A: 2, B: 3 }, { A: 1, B: 1 });
    const snapshot = JSON.stringify([r, NEW]);
    score(r, NEW);
    expect(JSON.stringify([r, NEW])).toBe(snapshot);
  });
});

describe('score — 有人沒投票（主機強制揭曉）', () => {
  it('沒投票的人不算猜中也不算沒猜中，不影響其他人', () => {
    // C 沒投票；A→S、B→A → 猜中 1、沒猜中 1，說書人 min=1
    const r = round('S', { S: 1, A: 2, B: 3, C: 4 }, { A: 1, B: 2 });
    expect(score(r, NEW)).toEqual({ S: 1, A: 2, B: 0, C: 0 });
  });

  it('全部沒人投票：每人 0 分', () => {
    const r = round('S', { S: 1, A: 2, B: 3 }, {});
    expect(score(r, NEW)).toEqual({ S: 0, A: 0, B: 0 });
  });

  it('只有一人投中說書人也算「全部猜中」', () => {
    const r = round('S', { S: 1, A: 2, B: 3 }, { A: 1 });
    expect(score(r, NEW)).toEqual({ S: 0, A: 1, B: 0 });
  });
});
