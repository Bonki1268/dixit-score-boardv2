import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRoom } from '../src/room.js';
import { createGame } from '../src/game.js';
import { createRulesStore, storytellerTable, trial } from '../src/admin.js';
import { PRESETS } from '../src/rules.js';

let dir, file;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dixit-')); file = path.join(dir, 'rules.json'); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('rules store — 存檔與預設', () => {
  it('沒有檔案時用「新版」', () => {
    expect(createRulesStore({ file }).current().preset).toBe('new');
  });

  it('設定後寫入 rules.json，重開沿用', () => {
    const s = createRulesStore({ file });
    s.set({ ...PRESETS.original, targetScore: 20 });
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).targetScore).toBe(20);
    expect(createRulesStore({ file }).current().targetScore).toBe(20);
  });

  it('設定檔損毀時退回預設，不會當掉', () => {
    fs.writeFileSync(file, '{oops');
    expect(createRulesStore({ file }).current().preset).toBe('new');
  });

  it('版本號每次修改加 1', () => {
    const s = createRulesStore({ file });
    const v = s.current().version;
    s.set({ ...s.current(), targetScore: 25 });
    expect(s.current().version).toBe(v + 1);
  });

  it('不合法的規則被拒絕且不改動目前規則', () => {
    const s = createRulesStore({ file });
    const r = s.set({ ...s.current(), targetScore: 1 });
    expect(r.ok).toBe(false);
    expect(r.errors[0].path).toBe('targetScore');
    expect(s.current().targetScore).toBe(30);
  });

  it('套用預設與修改欄位：與預設不同就標為 custom', () => {
    const s = createRulesStore({ file });
    s.set({ ...PRESETS.original });
    expect(s.current().preset).toBe('original');
    s.set({ ...s.current(), guesser: { correct: 5, allOrNone: 2 } });
    expect(s.current().preset).toBe('custom');
  });

  it('變更紀錄：時間與前後差異', () => {
    const s = createRulesStore({ file, now: () => 1000 });
    s.set({ ...s.current(), targetScore: 25 });
    const log = s.changelog();
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ at: 1000, changes: [{ path: 'targetScore', before: 30, after: 25 }] });
  });

  it('內容沒變就不記錄也不加版本', () => {
    const s = createRulesStore({ file });
    const v = s.current().version;
    expect(s.set({ ...s.current() }).ok).toBe(true);
    expect(s.current().version).toBe(v);
    expect(s.changelog()).toHaveLength(0);
  });
});

describe('試算', () => {
  it('依人數與猜中人數算各人得分', () => {
    // 5 人：4 位閒家、2 人猜中 → 說書人 2、猜中者各 1
    const t = trial({ players: 5, correct: 2 }, PRESETS.new);
    expect(t.storyteller).toBe(2);
    expect(t.guesser).toBe(1);
  });

  it('全猜中時套用 allOrNone 規則（原版：閒家 +2）', () => {
    const t = trial({ players: 4, correct: 3 }, PRESETS.original);
    expect(t).toMatchObject({ storyteller: 0, guesser: 2 });
  });

  it('3–8 人說書人得分對照表', () => {
    const table = storytellerTable(PRESETS.new);
    expect(table.map((r) => r.players)).toEqual([3, 4, 5, 6, 7, 8]);
    // 8 人：7 位閒家，猜中 1..6 → min(c, 7-c) = 1,2,3,3,2,1；0 與 7 為全沒/全猜中
    expect(table.at(-1).byCorrect).toEqual([0, 1, 2, 3, 3, 2, 1, 0]);
  });

  it('原版規則：部分猜中固定 3 分', () => {
    expect(storytellerTable(PRESETS.original)[0].byCorrect).toEqual([0, 3, 0]);
  });
});

describe('重算已完成回合', () => {
  function played() {
    const room = createRoom();
    const ids = Object.fromEntries(['S', 'A', 'B', 'C', 'D'].map((n) => [n, room.join(n).player.id]));
    const game = createGame({ room, rules: PRESETS.new });
    game.start(); game.advance('cardsRevealed');
    const sub = (n, c, v) => game.submit(ids[n], { card: c, vote: v });
    sub('S', 1); sub('A', 2, 1); sub('B', 3, 2); sub('C', 4, 1); sub('D', 5, 3);
    return { room, game, ids };
  }

  it('previewRecalc 顯示每人分數的前後變化，且不改動現況', () => {
    const { game, ids } = played();
    const p = game.previewRecalc(PRESETS.original);
    expect(p[ids.S]).toEqual({ before: 2, after: 3 });
    expect(p[ids.A]).toEqual({ before: 2, after: 4 });
    expect(game.history()[0].gain[ids.S]).toBe(2);
  });

  it('setRules(recalc:false) 只影響之後的回合', () => {
    const { room, game, ids } = played();
    game.setRules(PRESETS.original, { recalc: false });
    expect(room.state().players.find((p) => p.id === ids.S).score).toBe(2);
    expect(game.rules.preset).toBe('original');
  });

  it('setRules(recalc:true) 用紀錄重跑，更新分數與 history', () => {
    const { room, game, ids } = played();
    game.setRules(PRESETS.original, { recalc: true });
    expect(room.state().players.find((p) => p.id === ids.S).score).toBe(3);
    expect(game.history()[0]).toMatchObject({ rulesVersion: PRESETS.original.version });
    expect(game.history()[0].gain[ids.A]).toBe(4);
  });
});
