import { randomUUID, randomBytes } from 'node:crypto';

const MAX_NAME = 12;

/**
 * 玩家 status：active 參與回合；queued 下一回合才加入；left 永久離開（不能再接回，紀錄留給匯出，開新局時移除）。
 */
export function createRoom({ code, snapshot } = {}) {
  const room = snapshot
    ? { ...snapshot.room }
    : { code: code ?? randomBytes(2).toString('hex').toUpperCase(), phase: 'lobby', targetScore: 30 };
  const players = snapshot
    ? snapshot.players.map((p) => ({ ...p, connected: false }))
    : [];

  const newToken = () => randomBytes(16).toString('hex');
  const byId = (id) => players.find((p) => p.id === id);
  const inLobby = () => room.phase === 'lobby';
  const compact = () => {
    [...players].sort((a, b) => a.seat - b.seat).forEach((p, i) => { p.seat = i; });
  };

  return {
    join(rawName) {
      const name = String(rawName ?? '').trim();
      if (!name || [...name].length > MAX_NAME) return { ok: false, error: 'invalidName' };
      const same = players.find((p) => p.name === name);
      if (same) {
        if (same.status === 'left') return { ok: false, error: 'leftForGood' };
        return same.connected
          ? { ok: false, error: 'nameTaken' }
          : { ok: false, error: 'needsApproval', playerId: same.id };
      }
      const player = {
        id: randomUUID(), name, seat: players.reduce((m, p) => Math.max(m, p.seat + 1), 0), score: 0,
        token: newToken(), connected: true, status: inLobby() ? 'active' : 'queued',
      };
      players.push(player);
      return { ok: true, player };
    },

    rejoinByToken(token) {
      const player = players.find((p) => p.token === token);
      if (!player) return { ok: false, error: 'badToken' };
      if (player.status === 'left') return { ok: false, error: 'leftForGood' };
      player.connected = true;
      return { ok: true, player };
    },

    /** 主機確認後接回離線玩家，換發新 token。 */
    claim(playerId) {
      const player = byId(playerId);
      if (!player) return { ok: false, error: 'notFound' };
      if (player.status === 'left') return { ok: false, error: 'leftForGood' };
      player.token = newToken();
      player.connected = true;
      return { ok: true, player };
    },

    /** 踢出：完全移除（大廳時重新編號座位）。 */
    remove(playerId) {
      const i = players.findIndex((p) => p.id === playerId);
      if (i < 0) return { ok: false, error: 'notFound' };
      players.splice(i, 1);
      if (inLobby()) compact();
      return { ok: true };
    },

    /** 離開：大廳＝移除；遊戲中＝標為 left（永久離開，紀錄留到這局結束）。 */
    leave(playerId) {
      const p = byId(playerId);
      if (!p) return { ok: false, error: 'notFound' };
      if (inLobby()) return this.remove(playerId);
      p.status = 'left';
      p.connected = false;
      return { ok: true };
    },

    activateQueued() {
      for (const p of players) if (p.status === 'queued') p.status = 'active';
    },

    /** 開新局：移除已離開的人，其餘全部回到 active、分數歸零、座位重新編號，回到大廳。 */
    resetForNewGame() {
      for (let i = players.length - 1; i >= 0; i--) if (players[i].status === 'left') players.splice(i, 1);
      for (const p of players) { p.status = 'active'; p.score = 0; }
      compact();
      room.phase = 'lobby';
    },

    addScore(playerId, delta) {
      const p = byId(playerId);
      if (p) p.score += delta;
    },

    setScore(playerId, value) {
      const p = byId(playerId);
      if (p) p.score = value;
    },

    setPhase(phase) {
      room.phase = phase;
    },

    /** 依給定的 id 順序重排座位（必須剛好是全部玩家）。 */
    reorder(ids) {
      const same = ids.length === players.length && new Set(ids).size === ids.length && ids.every(byId);
      if (!same) return { ok: false, error: 'badOrder' };
      ids.forEach((id, i) => { byId(id).seat = i; });
      return { ok: true };
    },

    setConnected(playerId, connected) {
      const p = byId(playerId);
      if (p) p.connected = connected;
    },

    state() {
      return {
        room: { ...room },
        players: [...players]
          .sort((a, b) => a.seat - b.seat)
          .map(({ id, name, seat, score, connected, status }) => ({ id, name, seat, score, connected, status })),
      };
    },

    /** 完整存檔（含 token，讓玩家重開後能用原 token 接回）。 */
    snapshot() {
      return { room: { ...room }, players: players.map((p) => ({ ...p })) };
    },
  };
}
