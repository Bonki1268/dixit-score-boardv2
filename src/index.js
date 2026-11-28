import { exec } from 'node:child_process';
import fs from 'node:fs';
import { startServer } from './server.js';
import { pickLanAddresses } from './network.js';

if (process.env.FRESH) fs.rmSync('room.json', { force: true });
const srv = await startServer({ port: Number(process.env.PORT) || 3000, rulesFile: 'rules.json', stateFile: 'room.json' });
const lan = pickLanAddresses();
console.log(`Dixit 計分板已啟動（房間 ${srv.room.state().room.code}）`);
console.log(`  管理碼：${srv.adminCode}（規則後台 http://localhost:${srv.port}/admin）`);
console.log(`  大螢幕：http://localhost:${srv.port}/host`);
for (const a of lan) console.log(`  玩家加入：http://${a.address}:${srv.port}/join   (${a.name})`);
if (!lan.length) console.log('  找不到區網 IP，請確認已連上 Wi-Fi 或開啟熱點');
if (!process.env.NO_OPEN) {
  const url = `http://localhost:${srv.port}/host`;
  const cmd = process.platform === 'win32' ? `start "" ${url}` : process.platform === 'darwin' ? `open ${url}` : `xdg-open ${url}`;
  exec(cmd);
}
