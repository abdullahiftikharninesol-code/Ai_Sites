import { mkdir, mkdtemp, writeFile, symlink } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { build } from 'esbuild';

const repo = resolve(import.meta.dirname, '..');
await mkdir('D:/CodexTemp/local-catalog24', { recursive: true });
const root = await mkdtemp('D:/CodexTemp/local-catalog24/run-');
await symlink(resolve(repo, 'node_modules'), resolve(root, 'node_modules'), 'junction');
await writeFile(resolve(root, 'package.json'), '{"type":"module"}');
await build({ entryPoints: [resolve(repo, 'scripts/local-template-catalog.mjs')], outfile: resolve(root, 'server.mjs'),
  bundle: true, platform: 'node', format: 'esm', packages: 'external', logLevel: 'warning' });
const child = spawn(process.execPath, [resolve(root, 'server.mjs')], { cwd: repo, stdio: 'inherit', windowsHide: true,
  env: { ...process.env, NODE_ENV: 'development', LOCAL_CATALOG_DATA_ROOT: root, npm_config_offline: 'true',
    DATABASE: '', REDIS_URL: '', SITES_TEMPLATE_GCS_BUCKET: '', SITES_TEMPLATE_SOURCE_GCS_BUCKET: '',
    DEFAULT_AGENT_PROVIDER: 'mock', VERCEL_LIVE_PUBLISHING_ENABLED: 'false', VERCEL_PROJECT_LINKING_ENABLED: 'false',
    NODE_OPTIONS: `--require=${resolve(repo, 'template-drafts/catalog-24/.validation/block-env.cjs')}` } });
child.on('exit', code => { process.exitCode = code ?? 1; });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
