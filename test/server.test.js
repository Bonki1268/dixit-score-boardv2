import { describe, it, expect, afterEach } from 'vitest';
import net from 'node:net';
import { io as connect } from 'socket.io-client';
import { startServer } from '../src/server.js';

const open = [];
const track = (x) => (open.push(x), x);
afterEach(async () => {
  while (open.length) {
    const x = open.pop();
    await (x.close?.() ?? x.disconnect?.());
  }
});

const LAN = { en0: [{ family: 'IPv4', address: '192.168.1.23', internal: false }] };
const boot = (opts = {}) => startServer({ port: 0, ifaces: LAN, ...opts }).then(track);
const client = (srv) => track(connect(`http://127.0.0.1:${srv.port}`, { forceNew: true }));
const once = (sock, ev) => new Promise((res) => sock.once(ev, res));
const joinAs = async (srv, name) => {
  const s = client(srv);
  s.emit('join', { name });
  const joined = await once(s, 'joined');
  return { s, joined };
};

describe('HTTP', () => {
  it('/join 與 /host 可開啟；/api/info 給出區網網址與 QR', async () => {
    const srv = await boot();
    expect((await fetch(`http://127.0.0.1:${srv.port}/join`)).status).toBe(200);
    const admin = await fetch(`http://127.0.0.1:${srv.port}/admin`);
    expect(admin.status).toBe(200);
    expect(await admin.text()).toContain(srv.hostKey); // 主機本機開啟時帶入金鑰，可自動登入
    for (const f of ['common.css', 'icons.js', 'rules-text.js']) {
      expect((await fetch(`http://127.0.0.1:${srv.port}/${f}`)).status).toBe(200);
    }
    const presets = await (await fetch(`http://127.0.0.1:${srv.port}/api/presets`)).json();
    expect(Object.keys(presets)).toEqual(['new', 'original']);
    const host = await fetch(`http://127.0.0.1:${srv.port}/host`);
    expect(host.status).toBe(200);
    expect(await host.text()).toContain(srv.hostKey);
    const info = await (await fetch(`http://127.0.0.1:${srv.port}/api/info`)).json();
    expect(info.joinUrl).toBe(`http://192.168.1.23:${srv.port}/join`);
    expect(info.qr).toMatch(/^data:image\/png;base64,/);
  });

  it('埠號被占用時自動換下一個', async () => {
    const blocker = net.createServer();
    await new Promise((r) => blocker.listen(0, r));
    const taken = blocker.address().port;
    const srv = await boot({ port: taken });
    expect(srv.port).toBe(taken + 1);
    blocker.close();
  });
});

describe('Socket：加入與重連', () => {
  it('加入後收到 joined（含 id、token），所有人收到 state', async () => {
    const srv = await boot();
    const watcher = client(srv);
    const state = new Promise((res) => watcher.on('state', (st) => st.players.length && res(st)));
    const { joined } = await joinAs(srv, '小明');
    expect(joined).toMatchObject({ name: '小明' });
    expect(joined.token).toBeTruthy();
    const s = await state;
    expect(s.players.map((p) => p.name)).toEqual(['小明']);
    expect(JSON.stringify(s)).not.toContain(joined.token);
  });

  it('姓名無效或重複時回 joinError', async () => {
    const srv = await boot();
    await joinAs(srv, '小明');
    const s = client(srv);
    s.emit('join', { name: '小明' });
    expect(await once(s, 'joinError')).toMatchObject({ error: 'nameTaken' });
    s.emit('join', { name: '' });
    expect(await once(s, 'joinError')).toMatchObject({ error: 'invalidName' });
  });

  it('斷線後標為離線；帶 token 重連接回同一個玩家', async () => {
    const srv = await boot();
    const watcher = client(srv);
    const { s, joined } = await joinAs(srv, '小明');
    const offline = new Promise((res) =>
      watcher.on('state', (st) => st.players[0]?.connected === false && res(st)));
    s.disconnect();
    await offline;

    const again = client(srv);
    again.emit('join', { token: joined.token });
    const re = await once(again, 'joined');
    expect(re.id).toBe(joined.id);
  });

  it('無效 token 回 joinError', async () => {
    const srv = await boot();
    const s = client(srv);
    s.emit('join', { token: 'bad' });
    expect(await once(s, 'joinError')).toMatchObject({ error: 'badToken' });
  });

  it('同名接回：主機確認後才接回，換發新 token', async () => {
    const srv = await boot();
    const host = client(srv);
    host.emit('hostHello', { key: srv.hostKey });
    const { s, joined } = await joinAs(srv, '小明');
    s.disconnect();
    await new Promise((r) => setTimeout(r, 50));

    const again = client(srv);
    const req = once(host, 'rejoinRequest');
    again.emit('join', { name: '小明' });
    expect(await once(again, 'joinPending')).toBeTruthy();
    const { requestId, name } = await req;
    expect(name).toBe('小明');

    host.emit('approveRejoin', { requestId });
    const re = await once(again, 'joined');
    expect(re.id).toBe(joined.id);
    expect(re.token).not.toBe(joined.token);
  });

  it('主機也可以拒絕接回', async () => {
    const srv = await boot();
    const host = client(srv);
    host.emit('hostHello', { key: srv.hostKey });
    const { s } = await joinAs(srv, '小明');
    s.disconnect();
    await new Promise((r) => setTimeout(r, 50));
    const again = client(srv);
    const req = once(host, 'rejoinRequest');
    again.emit('join', { name: '小明' });
    const { requestId } = await req;
    host.emit('denyRejoin', { requestId });
    expect(await once(again, 'joinError')).toMatchObject({ error: 'denied' });
  });

  it('沒有正確 hostKey 的人不能核准接回', async () => {
    const srv = await boot();
    const host = client(srv);
    host.emit('hostHello', { key: srv.hostKey });
    const { s } = await joinAs(srv, '小明');
    s.disconnect();
    await new Promise((r) => setTimeout(r, 50));
    const again = client(srv);
    const req = once(host, 'rejoinRequest');
    again.emit('join', { name: '小明' });
    const { requestId } = await req;

    const intruder = client(srv);
    intruder.emit('hostHello', { key: 'wrong' });
    intruder.emit('approveRejoin', { requestId });
    let joinedEarly = false;
    again.once('joined', () => (joinedEarly = true));
    await new Promise((r) => setTimeout(r, 100));
    expect(joinedEarly).toBe(false);
  });
});

describe('管理員登入', () => {
  it('主機金鑰可以直接登入後台（不用管理碼）；錯誤金鑰不行', async () => {
    const srv = await boot();
    const a = client(srv);
    expect(await new Promise((r) => a.emit('adminLogin', { hostKey: 'bad' }, r))).toMatchObject({ ok: false });
    expect(await new Promise((r) => a.emit('adminLogin', { hostKey: srv.hostKey }, r))).toMatchObject({ ok: true });
    expect(await new Promise((r) => a.emit('adminInfo', {}, r))).toMatchObject({ ok: true });
  });
});
