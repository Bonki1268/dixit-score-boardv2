import { describe, it, expect, afterEach } from 'vitest';
import { io as connect } from 'socket.io-client';
import { startServer } from '../src/server.js';

const open = [];
const track = (x) => (open.push(x), x);
afterEach(async () => { while (open.length) { const x = open.pop(); await (x.close?.() ?? x.disconnect?.()); } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ask = (s, ev, p) => new Promise((res) => s.emit(ev, p, res));
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]);

async function voting() {
  const srv = track(await startServer({ port: 0, ifaces: {} }));
  const url = `http://127.0.0.1:${srv.port}`;
  const host = track(connect(url, { forceNew: true }));
  host.emit('hostHello', { key: srv.hostKey });
  for (const name of ['S', 'A', 'B']) {
    const s = track(connect(url, { forceNew: true }));
    s.emit('join', { name });
  }
  await sleep(50);
  const watcher = track(connect(url, { forceNew: true }));
  const states = [];
  watcher.on('state', (s) => states.push(s));
  return { srv, url, host, states };
}
const upload = (url, key, body = JPEG, type = 'image/jpeg') =>
  fetch(`${url}/api/photo?key=${key}`, { method: 'POST', headers: { 'content-type': type }, body });

describe('主持人手機拍照', () => {
  it('拍照頁要相機金鑰，金鑰不是主機金鑰', async () => {
    const { srv, url } = await voting();
    expect(srv.cameraKey).toBeTruthy();
    expect(srv.cameraKey).not.toBe(srv.hostKey);
    expect((await fetch(`${url}/camera`)).status).toBe(403);
    expect((await fetch(`${url}/camera?key=${srv.hostKey}`)).status).toBe(403);
    const ok = await fetch(`${url}/camera?key=${srv.cameraKey}`);
    expect(ok.status).toBe(200);
    expect(await ok.text()).toContain(srv.cameraKey);
  });

  it('沒有金鑰不能上傳', async () => {
    const { url, host } = await voting();
    await ask(host, 'advance', { action: 'start' }); await ask(host, 'advance', { action: 'cardsRevealed' });
    expect((await upload(url, 'nope')).status).toBe(403);
  });

  it('牌還沒翻開時上傳會被拒絕', async () => {
    const { srv, url, host } = await voting();
    await ask(host, 'advance', { action: 'start' });
    expect((await upload(url, srv.cameraKey)).status).toBe(409);
  });

  it('不是圖片就拒絕', async () => {
    const { srv, url, host } = await voting();
    await ask(host, 'advance', { action: 'start' }); await ask(host, 'advance', { action: 'cardsRevealed' });
    expect((await upload(url, srv.cameraKey, 'hi', 'text/plain')).status).toBe(415);
  });

  it('上傳成功：廣播照片、照片網址拿得到原本的內容', async () => {
    const { srv, url, host, states } = await voting();
    await ask(host, 'advance', { action: 'start' }); await ask(host, 'advance', { action: 'cardsRevealed' });
    const r = await upload(url, srv.cameraKey);
    expect(r.status).toBe(200);
    await sleep(30);
    const photo = states.at(-1).game.photo;
    const img = await fetch(`${url}/photos/${photo}`);
    expect(img.status).toBe(200);
    expect(img.headers.get('content-type')).toBe('image/jpeg');
    expect(Buffer.from(await img.arrayBuffer())).toEqual(JPEG);
  });

  it('下一回合舊照片就拿不到了', async () => {
    const { srv, url, host, states } = await voting();
    await ask(host, 'advance', { action: 'start' }); await ask(host, 'advance', { action: 'cardsRevealed' });
    await upload(url, srv.cameraKey);
    await sleep(30);
    const photo = states.at(-1).game.photo;
    await ask(host, 'forceEnd', {}); await ask(host, 'newGame', {});
    await sleep(30);
    expect(states.at(-1).game.photo).toBeUndefined();
    expect((await fetch(`${url}/photos/${photo}`)).status).toBe(404);
  });

  it('主機本機拿得到拍照頁的網址與 QR code', async () => {
    const { srv, url } = await voting();
    const info = await (await fetch(`${url}/api/info`)).json();
    expect(info.cameraUrl).toContain(srv.cameraKey);
    expect(info.cameraQr).toMatch(/^data:image\/png/);
  });
});
