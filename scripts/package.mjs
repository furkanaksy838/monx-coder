import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { zipSync, unzipSync } from 'fflate';

const root = process.cwd();
const files = {};
const secrets = ['NVIDIA_API_KEY', 'SAP_USER', 'SAP_PASSWORD']
  .map((key) => process.env[key]).filter((value) => value && value.length >= 4);
async function add(path) {
  const full = resolve(root, path);
  const data = new Uint8Array(await readFile(full));
  const text = new TextDecoder().decode(data);
  if (secrets.some((secret) => text.includes(secret)))
    throw new Error(`Özel ayar bulundu; paket oluşturulmadı: ${path}`);
  files[`monx-developer-ui/${path.replaceAll('\\', '/')}`] = data;
}
async function walk(dir) {
  for (const entry of await readdir(resolve(root, dir), { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) await walk(path);
    else await add(path);
  }
}
for (const dir of ['src', 'docs', 'scripts', 'dist']) await walk(dir);
for (const path of ['theia/package.json','theia/package-lock.json','theia/.npmrc','theia/README.md','theia/esbuild.mjs','theia/extension/package.json','theia/extension/tsconfig.json']) await add(path);
for (const dir of ['theia/scripts','theia/extension/src']) await walk(dir);
for (const name of ['monx-auth','monx-sap','monx-ai','monx-agents']) {
  await add(`theia/extensions/${name}/package.json`);
  await walk(`theia/extensions/${name}/src`);
}
for (const name of await readdir(resolve(root, 'server')))
  if (/\.(ts|mjs)$/.test(name)) await add(`server/${name}`);
for (const name of ['package.json', 'package-lock.json', 'tsconfig.json',
  'vite.config.ts', 'index.html', '.gitignore', '.env.example', 'README.md',
  'TASK_SCOPE.md', 'VERIFICATION.md', 'preview.png', 'preview-connections.png']) await add(name);
const archive = zipSync(files, { level: 6 });
const names = Object.keys(unzipSync(archive));
if (names.some((name) => /(?:^|\/)(?:\.env\.local|\.data|node_modules|\.npm-cache)(?:\/|$)/.test(name)))
  throw new Error('Paket sınırı kontrolü başarısız.');
const output = resolve(root, 'delivery', 'monx-developer-ui-hasan.zip');
await mkdir(resolve(root, 'delivery'), { recursive: true });
await writeFile(output, archive);
console.log(JSON.stringify({ archive: relative(root, output), files: names.length,
  bytes: archive.length, secretMatches: 0, privatePaths: 0 }));
