/**
 * 計算一回合每位玩家的得分（純函式，不改動輸入）。
 *
 * round: { storytellerId, cardOf: {玩家: 牌號}, voteOf: {閒家: 投幾號} }
 * rules: 見 rules.js
 * 回傳 { 玩家: 本回合得分 }
 */
export function score(round, rules) {
  const { storytellerId, cardOf, voteOf } = round;
  const players = Object.keys(cardOf);
  const ownerOf = new Map(players.map((p) => [cardOf[p], p]));

  const gain = Object.fromEntries(players.map((p) => [p, 0]));
  const votesReceived = Object.fromEntries(players.map((p) => [p, 0]));
  let correct = 0;
  let wrong = 0;
  const correctVoters = [];

  for (const [voter, cardNo] of Object.entries(voteOf)) {
    if (voter === storytellerId || !(voter in gain)) continue;
    const owner = ownerOf.get(cardNo);
    if (owner === undefined) continue;
    if (owner === storytellerId) {
      correct++;
      correctVoters.push(voter);
    } else {
      wrong++;
      votesReceived[owner]++;
    }
  }

  const voters = correct + wrong;
  const allOrNone = voters > 0 && (correct === 0 || wrong === 0);
  const { storyteller: st, guesser, decoy } = rules;

  // 說書人
  if (allOrNone) {
    gain[storytellerId] = st.allOrNone;
  } else if (voters > 0) {
    gain[storytellerId] =
      st.mode === 'fixed' ? st.fixed : Math.min(correct, wrong) * st.multiplier;
  }

  // 閒家
  if (allOrNone && guesser.allOrNone !== null) {
    for (const p of players) {
      if (p !== storytellerId && p in voteOf) gain[p] += guesser.allOrNone;
    }
  } else {
    for (const p of correctVoters) gain[p] += guesser.correct;
  }

  // 牌的主人（混淆卡）
  const capApplies =
    decoy.cap !== null && (decoy.capFromPlayers === null || players.length >= decoy.capFromPlayers);
  for (const p of players) {
    if (p === storytellerId) continue;
    const votes = capApplies ? Math.min(votesReceived[p], decoy.cap) : votesReceived[p];
    gain[p] += votes * decoy.perVote;
  }

  return gain;
}
