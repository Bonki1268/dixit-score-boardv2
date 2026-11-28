// 把規則物件轉成給人看的說明（玩家手機與大螢幕共用）
function describeRules(r) {
  const st = r.storyteller, g = r.guesser, d = r.decoy;
  const lines = [];
  lines.push(st.mode === 'fixed'
    ? `說書人：部分猜中得 ${st.fixed} 分；全部猜中或全沒猜中得 ${st.allOrNone} 分`
    : `說書人：得 min(猜中人數, 沒猜中人數) × ${st.multiplier} 分；全部猜中或全沒猜中得 ${st.allOrNone} 分`);
  lines.push(`猜中說書人的閒家 +${g.correct}` + (g.allOrNone === null ? '' : `；全部猜中或全沒猜中時每位閒家 +${g.allOrNone}`));
  lines.push(`你的牌每被投 1 票 +${d.perVote}` + (d.cap === null ? '（無上限）' : `（最多 ${d.cap} 票${d.capFromPlayers ? `，${d.capFromPlayers} 人以上才套用` : ''}）`));
  lines.push(`先到 ${r.targetScore} 分獲勝`);
  return lines;
}
