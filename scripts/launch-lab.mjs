import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createHash } from 'node:crypto';

// Diagnose an old Node installation before asking it to load TypeScript.
if (Number(process.versions.node.split('.')[0]) < 24) {
  console.error('Kernel Lab needs Node.js 24. Detected ' + process.version + ' at ' + process.execPath);
  process.exit(1);
}
const { createLabServer } = await import('../src/lab/server.ts');
const { projectRoot, dataRoot } = await import('../src/lab/store.ts');

// Reopening a launcher should only reuse a server for this copy and save directory.
const instance = createHash('sha256').update(JSON.stringify([projectRoot, dataRoot])).digest('hex');

const host = '127.0.0.1';
const port = Number(process.env.NARRATIVE_LAB_PORT || 4317);

async function ready(url) {
  try {
    const response = await fetch(url, {
      headers: { 'x-lab-launch': '1' }, redirect: 'error', signal: AbortSignal.timeout(2500)
    });
    if (response.headers.get('x-lab-instance') !== instance) return false;
    if (!response.ok || !(await response.text()).includes('src="/runtime.js"')) return false;
    const boot = await fetch(url + 'api/bootstrap', { redirect: 'error', signal: AbortSignal.timeout(2500) });
    if (!boot.ok) return false;
    const info = await boot.json();
    return Boolean(info.token && info.specId);
  } catch {
    return false;
  }
}

function show(url) {
  console.log('Kernel Lab is ready: ' + url);
  if (process.platform === 'win32' && !process.env.NARRATIVE_LAB_NO_BROWSER) {
    const opener = spawn('explorer.exe', [url], { windowsHide: true, stdio: 'ignore' });
    opener.on('error', () => console.log('Open this URL in your browser: ' + url));
    opener.unref();
  }
}

async function start() {
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error('NARRATIVE_LAB_PORT must be an integer from 0 to 65535.');
  }
  const { server } = await createLabServer({ persistSession: true });
  server.prependListener('request', (req, res) => {
    if (req.url === '/' && req.headers['x-lab-launch'] === '1') res.setHeader('x-lab-instance', instance);
  });
  const url = 'http://' + host + ':' + port + '/';
  try {
    server.listen(port, host);
    await once(server, 'listening');
  } catch (error) {
    if (!['EADDRINUSE', 'EACCES'].includes(error.code)) throw error;
    if (await ready(url)) {
      console.log('Using the existing Kernel Lab session.');
      show(url);
      return;
    }
    console.log('Port ' + port + ' is unavailable. Picking a free local port.');
    server.listen(0, host);
    await once(server, 'listening');
  }
  const actual = 'http://' + host + ':' + server.address().port + '/';
  if (!await ready(actual)) {
    server.close();
    throw new Error('The local homepage or bootstrap API failed its startup check.');
  }
  show(actual);
  console.log('Keep this window open. Press Ctrl+C to stop Kernel Lab.');
}

start().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
