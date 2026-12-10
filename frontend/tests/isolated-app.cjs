const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const {once} = require('node:events');
const {execFileSync, spawn} = require('node:child_process');

const repo = path.resolve(__dirname, '../..');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function freePort() {
  const socket = net.createServer();
  socket.listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const port = socket.address().port;
  await new Promise(resolve => socket.close(resolve));
  return port;
}

async function withIsolatedApp(test) {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'pm-browser-test-'));
  let child;
  try {
    const exe = path.join(temp, process.platform === 'win32' ? 'server.exe' : 'server');
    execFileSync('go', ['build', '-o', exe, './cmd/server'], {cwd:path.join(repo,'backend'),windowsHide:true,stdio:'inherit'});
    const host = '127.0.0.1:' + await freePort();
    child = spawn(exe, [], {cwd:temp, windowsHide:true, stdio:'ignore', env:{...process.env,
      DATABASE_DSN:'', REQUIRE_DATABASE:'false', REDIS_HOST:'', MINIO_ENDPOINT:'', APP_ENV:'test', ENV:'test',
      TOKEN_SECRET:'isolated-browser-test', BACKEND_ADDR:host, UPLOAD_DIR:path.join(temp,'uploads'), FRONTEND_DIR:path.join(repo,'frontend')}});
    const origin = 'http://' + host;
    for (let attempt = 0; attempt < 80; attempt++) {
      if (child.exitCode !== null) throw new Error('隔离测试服务未能启动');
      if (await fetch(origin).then(r => r.ok).catch(() => false)) break;
      await sleep(100);
    }
    await test(origin, temp);
  } finally {
    if (child && child.exitCode === null) { const ended = once(child, 'exit'); child.kill(); await ended; }
    if (path.dirname(path.resolve(temp)) !== path.resolve(os.tmpdir())) throw new Error('Unexpected test directory');
    await fs.rm(temp, {recursive:true,force:true,maxRetries:3});
  }
}

module.exports = {withIsolatedApp};
