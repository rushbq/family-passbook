/**
 * 本機測試資料：三條固定連結，加上前兩個月的完整紀錄。只寫 Emulator，不碰正式資料。
 *
 *   npm run emulator        # 另一個終端機先啟動
 *   npm run seed:emulator
 *   npm run dev:emulator
 */
import { createClient } from './lib/firestoreRest.mjs';

process.env.FIRESTORE_EMULATOR_HOST ??= '127.0.0.1:8080';
process.env.FIREBASE_PROJECT_ID = 'demo-family-passbook';

const client = await createClient();
const writes = [];
const now = new Date();

for (const role of ['first', 'second', 'third']) {
  const id = `emulator-invite-${role}-0001`;
  writes.push(client.setWrite(`invites/${id}`, { role, active: true, createdAt: now }));
  console.log(`${role.padEnd(7)} http://localhost:5173/family-passbook/#/k/${id}`);
}

[[8000, 7000, 4500], [8000, 6500, 4500]].forEach((amounts, index) => {
  const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 2 + index, 5, 4));
  const paidOn = date.toISOString().slice(0, 10);
  const month = paidOn.slice(0, 7);
  ['first', 'second', 'third'].forEach((role, order) => {
    writes.push(client.setWrite(`records/${month}_${role}`, {
      month, role, amount: amounts[order], note: role === 'second' ? '末五碼 12345' : '', paidOn, recordedAt: date,
      depositedOn: paidOn, depositedAt: date, originalAmount: null, correctedAt: null,
    }));
  });
});

writes.push(client.setWrite('settings/account', { bankCode: '000', bankName: '測試銀行', number: '12345678901234', updatedAt: now }));

await client.commit(writes);
console.log(`已寫入 Emulator ${writes.length} 筆。`);
