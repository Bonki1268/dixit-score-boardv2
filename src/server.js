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

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const isLoopback = (ip = '') => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(ip);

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

export async function startServer({ port = 3000, ifaces } = {}) {
  const app = express();
  const server = http.createServer(app);
  const io = new Server(server);
  const room = createRoom();
  const hostKey = randomBytes(8).toString('hex');
  const pending = new Map(); // requestId -> { socket, playerId, name }
  const hosts = new Set();
  const socketPlayer = new Map(); // socket.id -> playerId

  const broadcast = () => io.emit('state', room.state());
  const addresses = () => pickLanAddresses(ifaces);

  app.use(express.static(PUBLIC, { index: false }));
  app.get('/join', (_req, res) => res.sendFile(path.join(PUBLIC, 'join.html')));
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
    res.json({ joinUrl, addresses: list, code: room.state().room.code, qr: await QRCode.toDataURL(joinUrl, { margin: 1, width: 360 }) });
  });

  const accept = (socket, player) => {
    socketPlayer.set(socket.id, player.id);
    socket.emit('joined', { id: player.id, name: player.name, token: player.token });
    broadcast();
  };

  io.on('connection', (socket) => {
    socket.emit('state', room.state());

    socket.on('hostHello', ({ key } = {}) => {
      if (key === hostKey) hosts.add(socket.id);
    });

    socket.on('join', ({ name, token } = {}) => {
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
      const playerId = socketPlayer.get(socket.id);
      socketPlayer.delete(socket.id);
      if (playerId) {
        room.setConnected(playerId, false);
        broadcast();
      }
    });
  });

  const actualPort = await listen(server, port);
  return {
    port: actualPort,
    hostKey,
    room,
    io,
    close: () => new Promise((resolve) => {
      io.close(() => resolve());
    }),
  };
}
