import { copyFile, cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';

const { SUPABASE_URL: url, SUPABASE_PUBLISHABLE_KEY: key, GITHUB_ACTIONS } = process.env;
const diskConfig = await readFile('web/config.json', 'utf8').catch(error => {
  if (error.code !== 'ENOENT') throw error;
});
const config = (url || key) ? {url, key} : JSON.parse(diskConfig || 'null');
if (config && (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(config.url) ||
  !/^sb_publishable_[A-Za-z0-9_-]+$/.test(config.key))) {
  throw new Error('请提供 Supabase 项目 URL 和 sb_publishable_ 公钥。');
}
if (GITHUB_ACTIONS && !config) throw new Error('请先配置 Supabase GitHub Actions 仓库变量。');

await rm('dist', { recursive: true, force: true });
await cp('web', 'dist', { recursive: true, filter: path => !path.endsWith('/config.json') });
await mkdir('dist/vendor', { recursive: true });
await copyFile('node_modules/@supabase/supabase-js/dist/umd/supabase.js', 'dist/vendor/supabase.js');
await writeFile('dist/config.json', JSON.stringify(config));
