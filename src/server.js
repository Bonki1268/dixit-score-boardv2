import express from 'express';
import http from 'node:http';
import { randomBytes, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
import { Server } from 'socket.io';
import QRCode from 'qrcode';
import { createRoom } from './room.js';
import { pickLanAddresses } from './network.js';
import { createGame } from './game.js';
import { PRESETS } from './rules.js';
import { toTsv } from './export.js';
import { createRulesStore, trial, storytellerTable } from './admin.js';
import { validateRules } from './validate.js';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const isLoopback = (ip = '') => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(ip);

function readState(file) {
  if (!file) return null;
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    createGame({ room: createRoom({ snapshot: data.room }), rules: {}, snapshot: data.game }); // 驗證結構
    return data;
  } catch {
    return null;
  }
}

function writeState(file, data) {
  if (!file) return;
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, file);
}

function listen(server, port, tries = 10) {
  return new Promise((resolve, reject) => {
    const attempt = (p, left) => {
      const onError = (err) => {
        server.off('listening', onListening);
        if (err.code === 'EADDRINUSE' && left > 0 && p !== 0) attempt(p + 1, left - 1);
        else reject(err);
      };
      const onListening = () => {
        server.off('error', onError);
        resolve(server.address().port);
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(p);
    };
    attempt(port, tries);
  });
}

export async function startServer({ port = 3000, ifaces, rulesFile, stateFile } = {}) {
  const app = express();
  const server = http.createServer(app);
  const io = new Server(server);
  const store = createRulesStore({ file: rulesFile });
  const saved = readState(stateFile);
  const room = createRoom(saved ? { snapshot: saved.room } : {});
  const game = createGame({ room, rules: store.current(), ...(saved ? { snapshot: saved.game } : {}) });
  const save = () => writeState(stateFile, { room: room.snapshot(), game: game.snapshot() });
  const adminCode = String(Math.floor(1000 + Math.random() * 9000));
  const admins = new Set();
  const playerSocket = new Map(); // playerId -> socket
  const hostKey = randomBytes(8).toString('hex');
  const cameraKey = randomBytes(8).toString('hex'); // 只能上傳照片，給主持人手機用
  let photo = null; // { name, type, bytes }：只放記憶體、只留當回合（牌面有著作權，不寫硬碟）
  const pending = new Map(); // requestId -> { socket, playerId, name }
  const hosts = new Set();
  const socketPlayer = new Map(); // socket.id -> playerId

  const fullState = () => ({ ...room.state(), game: game.publicState() });
  const sendMine = (playerId) => playerSocket.get(playerId)?.emit('mine', game.playerView(playerId).mine);
  const broadcast = () => {
    if (photo && game.publicState().photo !== photo.name) photo = null;
    save();
    io.emit('state', fullState());
    for (const id of playerSocket.keys()) sendMine(id);
  };
  const addresses = () => pickLanAddresses(ifaces);

  app.use(express.static(PUBLIC, { index: false }));
  app.get('/photos/:name', (req, res) => {
    if (req.params.name !== photo?.name) return res.sendStatus(404);
    res.type(photo.type).set('Cache-Control', 'no-store').send(photo.bytes);
  });
  app.get('/camera', (req, res) => {
    if (req.query.key !== cameraKey) return res.status(403).send('請掃主機畫面上的拍照 QR code');
    const html = fs.readFileSync(path.join(PUBLIC, 'camera.html'), 'utf8').replaceAll('__CAMERA_KEY__', cameraKey);
    res.type('html').send(html);
  });
  const cameraOnly = (req, res, next) =>
    (req.query.key === cameraKey ? next() : res.status(403).json({ ok: false, error: 'forbidden' }));
  app.post('/api/photo', cameraOnly, express.raw({ type: () => true, limit: '20mb' }), (req, res) => {
    const type = req.get('content-type');
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(type) || !req.body?.length) {
      return res.status(415).json({ ok: false, error: 'notImage' });
    }
    const name = randomBytes(8).toString('hex');
    const r = game.setPhoto(name);
    if (!r.ok) return res.status(409).json(r);
    photo = { name, type, bytes: req.body };
    broadcast();
    res.json({ ok: true, photo: name });
  });
  app.get('/join', (_req, res) => res.sendFile(path.join(PUBLIC, 'join.html')));
  app.get('/admin', (req, res) => {
    // 主機本機開啟時帶入金鑰（自動登入）；其他裝置要輸入管理碼
    const key = isLoopback(req.socket.remoteAddress) ? hostKey : '';
    const html = fs.readFileSync(path.join(PUBLIC, 'admin.html'), 'utf8').replaceAll('__HOST_KEY__', key);
    res.type('html').send(html);
  });
  app.get('/api/presets', (_req, res) => res.json(PRESETS));
  app.get('/host', (req, res) => {
    if (!isLoopback(req.socket.remoteAddress)) return res.status(403).send('只有主機本身能開啟 /host');
    const html = fs.readFileSync(path.join(PUBLIC, 'host.html'), 'utf8').replaceAll('__HOST_KEY__', hostKey);
    res.type('html').send(html);
  });
  app.get('/api/info', async (req, res) => {
    const list = addresses();
    const chosen = list.find((a) => a.address === req.query.ip) ?? list[0];
    const host = chosen?.address ?? 'localhost';
    const joinUrl = `http://${host}:${actualPort}/join`;
    const camera = {};
    if (isLoopback(req.socket.remoteAddress)) {
      camera.cameraUrl = `http://${host}:${actualPort}/camera?key=${cameraKey}`;
      camera.cameraQr = await QRCode.toDataURL(camera.cameraUrl, { margin: 1, width: 240 });
    }
    res.json({ joinUrl, addresses: list, code: room.state().room.code, qr: await QRCode.toDataURL(joinUrl, { margin: 1, width: 360 }), ...camera });
  });

  const accept = (socket, player) => {
    socketPlayer.set(socket.id, player.id);
    playerSocket.set(player.id, socket);
    socket.emit('rules', store.current());
    socket.emit('joined', { id: player.id, name: player.name, token: player.token });
    broadcast();
  };

  io.on('connection', (socket) => {
    socket.emit('state', fullState());
    socket.emit('rules', store.current());

    socket.on('hostHello', ({ key } = {}) => {
      if (key === hostKey) hosts.add(socket.id);
    });

    const isHost = () => hosts.has(socket.id);
    const isAdmin = () => admins.has(socket.id);
    const guard = (ok, fn) => (payload = {}, ack = () => {}) =>
      (ok() ? fn(payload, ack) : ack({ ok: false, error: 'forbidden' }));

    socket.on('advance', guard(isHost, ({ action }, ack) => {
      const r = action === 'start' ? game.start() : game.advance(action);
      if (r.ok) broadcast();
      ack(r);
    }));
    socket.on('reveal', guard(isHost, ({ force }, ack) => {
      const r = game.reveal({ force: !!force });
      if (r.ok) broadcast();
      ack(r);
    }));
    socket.on('reorder', guard(isHost, ({ ids }, ack) => {
      if (game.publicState().phase !== 'lobby') return ack({ ok: false, error: 'wrongPhase' });
      const r = room.reorder(Array.isArray(ids) ? ids : []);
      if (r.ok) broadcast();
      ack(r);
    }));

    socket.on('submitFor', guard(isHost, ({ playerId, card, vote }, ack) => {
      const r = game.submit(playerId, { card, vote });
      if (r.ok) {
        for (const c of r.conflicts) for (const id of c.players) playerSocket.get(id)?.emit('conflict', { cardNo: c.cardNo });
        broadcast();
      }
      ack(r);
    }));
    socket.on('undo', guard(isHost, (_p, ack) => {
      const r = game.undo();
      if (r.ok) broadcast();
      ack(r);
    }));
    socket.on('forceEnd', guard(isHost, (_p, ack) => {
      const r = game.forceEnd();
      if (r.ok) broadcast();
      ack(r);
    }));
    socket.on('newGame', guard(isHost, (_p, ack) => {
      const r = game.newGame();
      if (r.ok) broadcast();
      ack(r);
    }));
    socket.on('kick', guard(isHost, ({ playerId }, ack) => {
      const target = playerSocket.get(playerId);
      const r = game.kick(playerId);
      if (r.ok) {
        playerSocket.delete(playerId);
        if (target) { socketPlayer.delete(target.id); target.emit('kicked'); }
        broadcast();
      }
      ack(r);
    }));
    socket.on('export', guard(isHost, (_p, ack) => {
      const { players: ps } = room.state();
      ack({ ok: true, tsv: toTsv({ players: ps, history: game.history(), changelog: store.changelog() }) });
    }));
    socket.on('leave', (_p, ack = () => {}) => {
      const playerId = socketPlayer.get(socket.id);
      if (!playerId) return ack({ ok: false, error: 'notJoined' });
      const r = game.leave(playerId);
      if (r.ok) {
        playerSocket.delete(playerId); socketPlayer.delete(socket.id);
        socket.emit('left');
        broadcast();
      }
      ack(r);
    });

    socket.on('submit', (payload = {}, ack = () => {}) => {
      const playerId = socketPlayer.get(socket.id);
      if (!playerId) return ack({ ok: false, error: 'notJoined' });
      const r = game.submit(playerId, payload);
      if (r.ok) {
        for (const c of r.conflicts) {
          for (const id of c.players) playerSocket.get(id)?.emit('conflict', { cardNo: c.cardNo });
        }
        broadcast();
      }
      ack(r);
    });

    socket.on('adminLogin', ({ code, hostKey: key } = {}, ack = () => {}) => {
      if (code !== adminCode && !(key && key === hostKey)) return ack({ ok: false, error: 'badCode' });
      admins.add(socket.id);
      ack({ ok: true });
    });
    socket.on('adminInfo', guard(isAdmin, (_p, ack) =>
      ack({ ok: true, rules: store.current(), changelog: store.changelog(), table: storytellerTable(store.current()) })));
    socket.on('trial', guard(isAdmin, ({ players, correct, rules }, ack) => {
      const errors = validateRules(rules);
      if (errors.length) return ack({ ok: false, errors });
      ack({ ok: true, trial: trial({ players, correct }, rules), table: storytellerTable(rules) });
    }));
    socket.on('previewRecalc', guard(isAdmin, ({ rules }, ack) => {
      const errors = validateRules(rules);
      if (errors.length) return ack({ ok: false, errors });
      ack({ ok: true, preview: game.previewRecalc(rules) });
    }));
    socket.on('setRules', guard(isAdmin, ({ rules, recalc }, ack) => {
      const r = store.set(rules);
      if (!r.ok) return ack(r);
      if (r.changed) {
        game.setRules(store.current(), { recalc: !!recalc });
        io.emit('rules', store.current());
        broadcast();
      }
      ack({ ok: true, rules: store.current() });
    }));

    socket.on('join', ({ name, token } = {}) => {
      const known = room.state().players.some((p) => p.name === String(name ?? '').trim());
      if (!token && game.publicState().phase === 'ended' && !known) {
        return socket.emit('joinError', { error: 'gameEnded' });
      }
      if (token) {
        const r = room.rejoinByToken(token);
        return r.ok ? accept(socket, r.player) : socket.emit('joinError', { error: r.error });
      }
      const r = room.join(name);
      if (r.ok) return accept(socket, r.player);
      if (r.error !== 'needsApproval') return socket.emit('joinError', { error: r.error });
      const requestId = randomUUID();
      pending.set(requestId, { socket, playerId: r.playerId, name: String(name).trim() });
      socket.emit('joinPending', { name: String(name).trim() });
      for (const id of hosts) io.to(id).emit('rejoinRequest', { requestId, name: String(name).trim() });
    });

    const hostOnly = (fn) => (payload = {}) => {
      if (!hosts.has(socket.id)) return;
      const req = pending.get(payload.requestId);
      if (!req) return;
      pending.delete(payload.requestId);
      fn(req);
    };
    socket.on('approveRejoin', hostOnly((req) => {
      const r = room.claim(req.playerId);
      if (r.ok) accept(req.socket, r.player);
      else req.socket.emit('joinError', { error: r.error });
    }));
    socket.on('denyRejoin', hostOnly((req) => req.socket.emit('joinError', { error: 'denied' })));

    socket.on('disconnect', () => {
      hosts.delete(socket.id);
      admins.delete(socket.id);
      const playerId = socketPlayer.get(socket.id);
      socketPlayer.delete(socket.id);
      if (playerId && playerSocket.get(playerId) === socket) {
        playerSocket.delete(playerId);
        room.setConnected(playerId, false);
        broadcast();
      }
    });
  });

  const actualPort = await listen(server, port);
  return {
    port: actualPort,
    hostKey,
    cameraKey,
    adminCode,
    room,
    io,
    close: () => new Promise((resolve) => {
      io.close(() => resolve());
    }),
  };
}
