import { describe, it, expect } from 'vitest';
import { validateRound, validateRules } from '../src/validate.js';
import { PRESETS } from '../src/rules.js';

const ok = { storytellerId: 'S', cardOf: { S: 1, A: 2, B: 3 }, voteOf: { A: 1, B: 2 } };

describe('validateRound — 揭曉前檢查', () => {
  it('合法的回合沒有錯誤', () => {
    expect(validateRound(ok)).toEqual([]);
  });

  it('牌號重複：回報衝突的玩家', () => {
    const r = { ...ok, cardOf: { S: 1, A: 2, B: 2 } };
    expect(validateRound(r)).toContainEqual({ type: 'duplicateCard', cardNo: 2, players: ['A', 'B'] });
  });

  it('牌號超出 1–N', () => {
    const r = { ...ok, cardOf: { S: 1, A: 2, B: 4 } };
    expect(validateRound(r)).toContainEqual({ type: 'cardOutOfRange', player: 'B', cardNo: 4 });
  });

  it('閒家不能投自己的牌號', () => {
    const r = { ...ok, voteOf: { A: 2, B: 2 } };
    expect(validateRound(r)).toContainEqual({ type: 'selfVote', player: 'A' });
  });

  it('投票號碼超出範圍', () => {
    const r = { ...ok, voteOf: { A: 9 } };
    expect(validateRound(r)).toContainEqual({ type: 'voteOutOfRange', player: 'A', cardNo: 9 });
  });

  it('說書人不投票', () => {
    const r = { ...ok, voteOf: { S: 2, A: 1 } };
    expect(validateRound(r)).toContainEqual({ type: 'storytellerVoted', player: 'S' });
  });

  it('沒送出的人不算錯誤（主機可強制揭曉）', () => {
    expect(validateRound({ ...ok, voteOf: {} })).toEqual([]);
  });
});

describe('validateRules — 規則 schema', () => {
  it('預設規則組都合法', () => {
    expect(validateRules(PRESETS.new)).toEqual([]);
    expect(validateRules(PRESETS.original)).toEqual([]);
  });

  it('分數不能是負數', () => {
    const r = { ...PRESETS.new, guesser: { correct: -1, allOrNone: null } };
    expect(validateRules(r)).toContainEqual({ path: 'guesser.correct', message: expect.any(String) });
  });

  it('目標分數至少 5', () => {
    expect(validateRules({ ...PRESETS.new, targetScore: 4 })).toContainEqual({
      path: 'targetScore',
      message: expect.any(String),
    });
  });

  it('mode 只能是 balance 或 fixed', () => {
    const r = { ...PRESETS.new, storyteller: { ...PRESETS.new.storyteller, mode: 'x' } };
    expect(validateRules(r)).toContainEqual({ path: 'storyteller.mode', message: expect.any(String) });
  });

  it('allOrNone / cap 允許 null，但不允許非數字', () => {
    const r = { ...PRESETS.new, decoy: { perVote: 1, cap: 'abc', capFromPlayers: null } };
    expect(validateRules(r)).toContainEqual({ path: 'decoy.cap', message: expect.any(String) });
  });
});

describe('validateRound — 指定玩家總數', () => {
  it('部分玩家未送出牌號時，範圍仍以總人數 N 計算', () => {
    const r = { storytellerId: 'S', cardOf: { S: 1, A: 4 }, voteOf: {} };
    expect(validateRound(r)).toContainEqual({ type: 'cardOutOfRange', player: 'A', cardNo: 4 });
    expect(validateRound(r, { n: 4 })).toEqual([]);
  });
});
