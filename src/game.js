import { score } from './score.js';
import { validateRound } from './validate.js';

/** 回合流程：lobby → story → vote → reveal → (story | ended) */
export function createGame({ room, rules, snapshot }) {
  let phase = 'lobby';
  let roundNo = 0;
  let tellerId = null;
  let tellerSeat = -1;
  let cardOf = {};
  let voteOf = {};
  let reveal = null;
  let winners = [];
  let photo = null; // 本回合桌面照片的名稱；照片本身只在伺服器記憶體，不進存檔與紀錄
  const history = [];

  if (snapshot) {
    ({ phase, roundNo, tellerId, tellerSeat, cardOf, voteOf, reveal, winners } = structuredClone(snapshot));
    history.push(...structuredClone(snapshot.history));
  }

  const players = () => room.state().players.filter((p) => p.status === 'active');
  const ids = () => players().map((p) => p.id);
  const storytellerId = () => tellerId;
  const setTeller = (p) => { tellerId = p?.id ?? null; tellerSeat = p?.seat ?? tellerSeat; };
  /** 座位在目前說書人之後的第一位（沒有就回到第一位）。 */
  const nextTeller = () => players().find((p) => p.seat > tellerSeat) ?? players()[0];
  const submittedIds = () =>
    ids().filter((id) => id in cardOf && (id === storytellerId() || id in voteOf));

  const conflicts = () =>
    validateRound({ storytellerId: storytellerId(), cardOf, voteOf }, { n: players().length })
      .filter((e) => e.type === 'duplicateCard')
      .map(({ cardNo, players: ps }) => ({ cardNo, players: ps }));

  const syncPhase = () => room.setPhase(phase);
  const resetRound = () => { cardOf = {}; voteOf = {}; reveal = null; photo = null; };

  /** 離開／踢出共用：人數檢查、處理進行中的回合。 */
  function removeFrom(playerId, doRemove) {
    const target = room.state().players.find((p) => p.id === playerId);
    if (!target) return { ok: false, error: 'notFound' };
    const running = !['lobby', 'ended'].includes(phase);
    if (running && target.status === 'active' && players().length <= 3) return { ok: false, error: 'tooFewPlayers' };
    const wasTeller = playerId === tellerId;
    doRemove(playerId);
    if (phase === 'vote') { cardOf = {}; voteOf = {}; }
    if ((phase === 'story' || phase === 'vote') && wasTeller) {
      setTeller(nextTeller()); phase = 'story'; resetRound(); syncPhase();
    }
    return { ok: true };
  }

  const game = {
    get rules() { return rules; },

    start() {
      if (phase !== 'lobby') return { ok: false, error: 'wrongPhase' };
      if (players().length < 3) return { ok: false, error: 'notEnoughPlayers' };
      phase = 'story'; roundNo = 1; tellerSeat = -1; setTeller(nextTeller()); resetRound(); syncPhase();
      return { ok: true };
    },

    advance(action) {
      if (action === 'cardsRevealed' && phase === 'story') {
        phase = 'vote'; syncPhase();
        return { ok: true };
      }
      if (action === 'next' && phase === 'reveal') {
        const top = Math.max(...players().map((p) => p.score));
        if (top >= rules.targetScore) {
          winners = players().filter((p) => p.score === top).map((p) => p.id);
          phase = 'ended';
        } else {
          room.activateQueued();
          phase = 'story'; roundNo++; setTeller(nextTeller()); resetRound();
        }
        syncPhase();
        return { ok: true };
      }
      return { ok: false, error: 'wrongPhase' };
    },

    submit(playerId, { card, vote } = {}) {
      if (phase !== 'vote') return { ok: false, error: 'wrongPhase' };
      if (!ids().includes(playerId)) {
        const known = room.state().players.some((p) => p.id === playerId);
        return { ok: false, error: known ? 'notActive' : 'unknownPlayer' };
      }
      const n = players().length;
      const inRange = (x) => Number.isInteger(x) && x >= 1 && x <= n;
      if (!inRange(card)) return { ok: false, error: 'cardOutOfRange' };
      const isTeller = playerId === storytellerId();
      if (!isTeller) {
        if (vote === undefined || vote === null) return { ok: false, error: 'missingVote' };
        if (!inRange(vote)) return { ok: false, error: 'voteOutOfRange' };
        if (vote === card) return { ok: false, error: 'selfVote' };
      }
      cardOf[playerId] = card;
      if (isTeller) delete voteOf[playerId]; else voteOf[playerId] = vote;

      const found = conflicts();
      if (!found.length && submittedIds().length === n) game.reveal();
      return { ok: true, conflicts: found };
    },

    reveal({ force = false } = {}) {
      if (phase !== 'vote') return { ok: false, error: 'wrongPhase' };
      const teller = storytellerId();
      if (!(teller in cardOf)) return { ok: false, error: 'storytellerMissing' };
      if (conflicts().length) return { ok: false, error: 'conflict' };
      if (!force && submittedIds().length < players().length) return { ok: false, error: 'incomplete' };

      // 只計入完整送出的人；沒送出的當作沒投票
      const done = new Set(submittedIds());
      const round = {
        storytellerId: teller,
        cardOf: Object.fromEntries(Object.entries(cardOf).filter(([id]) => done.has(id))),
        voteOf: Object.fromEntries(Object.entries(voteOf).filter(([id]) => done.has(id))),
      };
      const raw = score(round, rules);
      const gain = Object.fromEntries(ids().map((id) => [id, raw[id] ?? 0]));
      for (const [id, g] of Object.entries(gain)) room.addScore(id, g);

      reveal = { cardOf: round.cardOf, voteOf: round.voteOf, gain };
      history.push({ no: roundNo, storytellerId: teller, ...structuredClone(reveal), rulesVersion: rules.version });
      phase = 'reveal'; syncPhase();
      return { ok: true };
    },

    history: () => history,

    /** 主持人拍的桌面照片：牌翻開後才能放，可重拍，下一回合清掉。 */
    setPhoto(name) {
      if (phase !== 'vote' && phase !== 'reveal' && !(phase === 'ended' && reveal)) return { ok: false, error: 'wrongPhase' };
      photo = name;
      return { ok: true };
    },

    /** 復原上一回合：扣回分數，回到該回合的投票階段（選擇保留，可修改後重新揭曉）。 */
    undo() {
      const last = history.at(-1);
      if (!['reveal', 'ended'].includes(phase) || !last || last.no !== roundNo) {
        return { ok: false, error: 'nothingToUndo' };
      }
      for (const [id, g] of Object.entries(last.gain)) room.addScore(id, -g);
      history.pop();
      cardOf = structuredClone(last.cardOf); voteOf = structuredClone(last.voteOf);
      reveal = null; winners = [];
      phase = 'vote'; syncPhase();
      return { ok: true };
    },

    /** 主機強制結束：進行中的回合不計分，目前分數最高者獲勝。 */
    forceEnd() {
      if (['lobby', 'ended'].includes(phase)) return { ok: false, error: 'wrongPhase' };
      const top = Math.max(...players().map((p) => p.score));
      winners = players().filter((p) => p.score === top).map((p) => p.id);
      phase = 'ended'; syncPhase();
      return { ok: true };
    },

    /** 結束後開新局：同一批玩家、分數歸零、回到大廳（規則沿用）。 */
    newGame() {
      if (phase !== 'ended') return { ok: false, error: 'wrongPhase' };
      room.resetForNewGame();
      phase = 'lobby'; roundNo = 0; tellerId = null; tellerSeat = -1; winners = [];
      resetRound(); history.length = 0;
      return { ok: true };
    },

    /** 玩家離開（分數保留）。 */
    leave(playerId) {
      return removeFrom(playerId, (id) => room.leave(id));
    },

    /** 主機踢出玩家（從名單移除）。 */
    kick(playerId) {
      return removeFrom(playerId, (id) => room.remove(id));
    },

    snapshot() {
      return structuredClone({ phase, roundNo, tellerId, tellerSeat, cardOf, voteOf, reveal, winners, history });
    },

    /** 用新規則重算已完成回合，回傳 { 玩家: {before, after} }；不改動任何資料。 */
    previewRecalc(newRules) {
      const sums = Object.fromEntries(ids().map((id) => [id, 0]));
      for (const h of history) {
        const g = score({ storytellerId: h.storytellerId, cardOf: h.cardOf, voteOf: h.voteOf }, newRules);
        for (const id of ids()) sums[id] += g[id] ?? 0;
      }
      return Object.fromEntries(players().map((p) => [p.id, { before: p.score, after: sums[p.id] }]));
    },

    /** 換規則；recalc 為 true 時，用紀錄以新規則重算所有已完成回合。 */
    setRules(newRules, { recalc = false } = {}) {
      if (recalc) {
        const preview = game.previewRecalc(newRules);
        for (const h of history) {
          const g = score({ storytellerId: h.storytellerId, cardOf: h.cardOf, voteOf: h.voteOf }, newRules);
          h.gain = Object.fromEntries(ids().map((id) => [id, g[id] ?? 0]));
          h.rulesVersion = newRules.version;
          if (reveal && h.no === roundNo) reveal.gain = h.gain;
        }
        for (const [id, { after }] of Object.entries(preview)) room.setScore(id, after);
      }
      rules = newRules;
      return { ok: true };
    },

    /** 送給所有裝置的狀態：揭曉前只有「誰已送出」。 */
    publicState() {
      return {
        phase, roundNo, storytellerId: phase === 'lobby' ? null : storytellerId(),
        submitted: phase === 'vote' ? submittedIds() : [],
        ...(reveal ? { reveal } : {}),
        ...(phase === 'ended' ? { winners } : {}),
        ...(photo ? { photo } : {}),
      };
    },

    /** 某位玩家自己的選擇（只含自己的）。 */
    playerView(playerId) {
      const mine = {};
      if (playerId in cardOf) mine.card = cardOf[playerId];
      if (playerId in voteOf) mine.vote = voteOf[playerId];
      return { mine, conflict: conflicts().some((c) => c.players.includes(playerId)) };
    },
  };
  return game;
}
