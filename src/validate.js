/** 揭曉前檢查：回傳錯誤清單，空陣列代表可以揭曉。未送出不算錯誤。 */
export function validateRound(round, { n: total } = {}) {
  const { storytellerId, cardOf, voteOf } = round;
  const players = Object.keys(cardOf);
  const n = total ?? players.length;
  const errors = [];
  const inRange = (no) => Number.isInteger(no) && no >= 1 && no <= n;

  const byCard = new Map();
  for (const p of players) {
    const no = cardOf[p];
    if (!inRange(no)) {
      errors.push({ type: 'cardOutOfRange', player: p, cardNo: no });
      continue;
    }
    byCard.set(no, [...(byCard.get(no) ?? []), p]);
  }
  for (const [cardNo, owners] of byCard) {
    if (owners.length > 1) errors.push({ type: 'duplicateCard', cardNo, players: owners });
  }

  for (const [p, no] of Object.entries(voteOf)) {
    if (p === storytellerId) {
      errors.push({ type: 'storytellerVoted', player: p });
    } else if (!inRange(no)) {
      errors.push({ type: 'voteOutOfRange', player: p, cardNo: no });
    } else if (cardOf[p] === no) {
      errors.push({ type: 'selfVote', player: p });
    }
  }
  return errors;
}

const isScore = (v) => Number.isFinite(v) && v >= 0;
const isScoreOrNull = (v) => v === null || isScore(v);

/** 規則 schema 檢查：回傳 [{path, message}]，空陣列代表合法。 */
export function validateRules(rules) {
  const errors = [];
  const check = (path, ok, message) => {
    if (!ok) errors.push({ path, message });
  };
  const { storyteller: st = {}, guesser: g = {}, decoy: d = {} } = rules ?? {};

  check('storyteller.mode', st.mode === 'balance' || st.mode === 'fixed', '必須是 balance 或 fixed');
  check('storyteller.multiplier', isScore(st.multiplier), '不能是負數');
  check('storyteller.fixed', isScore(st.fixed), '不能是負數');
  check('storyteller.allOrNone', isScore(st.allOrNone), '不能是負數');
  check('guesser.correct', isScore(g.correct), '不能是負數');
  check('guesser.allOrNone', isScoreOrNull(g.allOrNone), '必須是 null 或不小於 0 的數字');
  check('decoy.perVote', isScore(d.perVote), '不能是負數');
  check('decoy.cap', isScoreOrNull(d.cap), '必須是 null 或不小於 0 的數字');
  check('decoy.capFromPlayers', isScoreOrNull(d.capFromPlayers), '必須是 null 或不小於 0 的數字');
  check('targetScore', Number.isFinite(rules?.targetScore) && rules.targetScore >= 5, '至少 5');
  return errors;
}
