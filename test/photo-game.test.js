import { describe, it, expect } from 'vitest';
import { createRoom } from '../src/room.js';
import { createGame } from '../src/game.js';
import { PRESETS } from '../src/rules.js';

function setup() {
  const room = createRoom();
  const ids = Object.fromEntries(['S', 'A', 'B'].map((n) => [n, room.join(n).player.id]));
  const game = createGame({ room, rules: { ...PRESETS.new, targetScore: 99 } });
  const play = () => { game.submit(ids.S, { card: 1 }); game.submit(ids.A, { card: 2, vote: 1 }); game.submit(ids.B, { card: 3, vote: 2 }); };
  return { room, game, play };
}
const photo = (game) => game.publicState().photo;

describe('回合照片（只保留當回合）', () => {
  it('牌翻開之前不能放照片', () => {
    const { game } = setup();
    expect(game.setPhoto('a')).toMatchObject({ ok: false, error: 'wrongPhase' });
    game.start();
    expect(game.setPhoto('a')).toMatchObject({ ok: false, error: 'wrongPhase' });
  });

  it('投票時拍的照片揭曉後還在，可以重拍', () => {
    const { game, play } = setup();
    game.start(); game.advance('cardsRevealed');
    expect(game.setPhoto('a').ok).toBe(true);
    play();
    expect(photo(game)).toBe('a');
    expect(game.setPhoto('b').ok).toBe(true);
    expect(photo(game)).toBe('b');
  });

  it('照片不進回合紀錄，下一回合就清掉', () => {
    const { game, play } = setup();
    game.start(); game.advance('cardsRevealed'); game.setPhoto('a'); play();
    expect(JSON.stringify(game.history())).not.toContain('"a"');
    game.advance('next');
    expect(photo(game)).toBeUndefined();
  });

  it('復原回合後照片還在', () => {
    const { game, play } = setup();
    game.start(); game.advance('cardsRevealed'); game.setPhoto('a'); play();
    game.undo();
    expect(photo(game)).toBe('a');
  });

  it('存檔不含照片', () => {
    const { room, game } = setup();
    game.start(); game.advance('cardsRevealed'); game.setPhoto('a');
    const again = createGame({ room, rules: PRESETS.new, snapshot: game.snapshot() });
    expect(photo(again)).toBeUndefined();
  });
});
