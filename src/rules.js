export const PRESETS = {
  // 新版：說書人依猜中人數、猜中 +1、混淆卡每票 +1（無上限）
  new: {
    version: 1,
    preset: 'new',
    storyteller: { mode: 'balance', multiplier: 1, fixed: 3, allOrNone: 0 },
    guesser: { correct: 1, allOrNone: null },
    decoy: { perVote: 1, cap: null, capFromPlayers: null },
    targetScore: 30,
  },
  // 原版 Dixit：說書人固定 3、猜中 +3、全猜中/全沒猜中其他人各 +2
  original: {
    version: 1,
    preset: 'original',
    storyteller: { mode: 'fixed', multiplier: 1, fixed: 3, allOrNone: 0 },
    guesser: { correct: 3, allOrNone: 2 },
    decoy: { perVote: 1, cap: null, capFromPlayers: null },
    targetScore: 30,
  },
};
