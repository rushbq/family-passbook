/**
 * 建立或查看三條專屬連結（老一、老二、老三各一條）。
 *
 *   npm run setup:invites                          # 查看目前連結，預覽要做的事
 *   npm run setup:invites -- --apply               # 補齊還沒有連結的人
 *   npm run setup:invites -- --apply --renew=third # 換新某一條（first／second／third），舊的立即失效
 *
 * 連結就是身分：只傳給對應的人，不要公開貼出。
 */
import { randomBytes } from 'node:crypto';
import { createClient, parseFlags } from './lib/firestoreRest.mjs';

const LABEL = { first: '老一', second: '老二', third: '老三' };
const { flags } = parseFlags(process.argv.slice(2));
const { apply, renew } = flags;
const baseUrl = flags['base-url'] ?? 'https://rushbq.github.io/family-passbook/';
if (renew !== undefined && !(renew in LABEL)) throw new Error('--renew 請指定 first、second 或 third。');

const client = await createClient();
console.log(`Firebase 專案：${client.projectId}${client.emulator ? '（Emulator）' : ''}`);

const active = (await client.listDocuments('invites')).filter(({ data }) => data.active);
const writes = [];
const links = {};

for (const role of Object.keys(LABEL)) {
  const current = active.filter(({ data }) => data.role === role);
  if (current.length > 0 && renew !== role) {
    links[role] = current[0].id;
    continue;
  }
  links[role] = randomBytes(24).toString('base64url');
  writes.push(client.createWrite(`invites/${links[role]}`, { role, active: true, createdAt: new Date() }));
  for (const { id } of current) writes.push(client.patchWrite(`invites/${id}`, { active: false }));
  console.log(`${apply ? '' : '（預覽）'}${current.length > 0 ? '換新' : '建立'}${LABEL[role]}的連結`);
  if (!apply) delete links[role];
}

if (apply && writes.length > 0) await client.commit(writes);
for (const [role, id] of Object.entries(links)) console.log(`${LABEL[role]}  ${baseUrl}#/k/${id}`);
if (!apply && writes.length > 0) console.log('尚未寫入，確認後加上 --apply。');
