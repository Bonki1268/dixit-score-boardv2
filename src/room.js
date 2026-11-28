import { randomUUID, randomBytes } from 'node:crypto';

const MAX_NAME = 12;

export function createRoom({ code = randomBytes(2).toString('hex').toUpperCase() } = {}) {
  const room = { code, phase: 'lobby', targetScore: 30 };
  const players = [];

  const newToken = () => randomBytes(16).toString('hex');
  const byId = (id) => players.find((p) => p.id === id);

  return {
    join(rawName) {
      const name = String(rawName ?? '').trim();
      if (!name || [...name].length > MAX_NAME) return { ok: false, error: 'invalidName' };
      const same = players.find((p) => p.name === name);
      if (same) {
        return same.connected
          ? { ok: false, error: 'nameTaken' }
          : { ok: false, error: 'needsApproval', playerId: same.id };
      }
      const player = {
        id: randomUUID(), name, seat: players.length, score: 0, token: newToken(), connected: true,
      };
      players.push(player);
      return { ok: true, player };
    },

    rejoinByToken(token) {
      const player = players.find((p) => p.token === token);
      if (!player) return { ok: false, error: 'badToken' };
      player.connected = true;
      return { ok: true, player };
    },

    /** 主機確認後接回離線玩家，換發新 token。 */
    claim(playerId) {
      const player = byId(playerId);
      if (!player) return { ok: false, error: 'notFound' };
      player.token = newToken();
      player.connected = true;
      return { ok: true, player };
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
          .map(({ id, name, seat, score, connected }) => ({ id, name, seat, score, connected })),
      };
    },
  };
}
