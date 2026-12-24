/**
 * 設定畫面上顯示的匯款戶頭。依提示輸入，確認後才寫入；要更換時重跑一次即可。
 *
 *   npm run setup:account
 *
 * 帳號只存在 Firestore，持有專屬連結的人才讀得到。不要寫進程式或 .env（repo 是公開的）。
 */
import { createInterface } from 'node:readline/promises';
import { createClient } from './lib/firestoreRest.mjs';

const client = await createClient();
console.log(`Firebase 專案：${client.projectId}${client.emulator ? '（Emulator）' : ''}`);

const prompt = createInterface({ input: process.stdin, output: process.stdout });
const bankCode = (await prompt.question('銀行代碼（3 碼）：')).trim();
const bankName = (await prompt.question('銀行名稱（例如 郵局）：')).trim();
const number = (await prompt.question('戶頭帳號：')).replace(/[\s-]/g, '');

const problem = !/^\d{3}$/.test(bankCode) ? '銀行代碼要是 3 碼數字'
  : !bankName || bankName.length > 20 ? '銀行名稱要 1～20 字'
    : !/^\d{6,16}$/.test(number) ? '帳號要是 6～16 碼數字' : null;

if (problem) {
  console.log(`沒有寫入：${problem}。`);
  process.exitCode = 1;
} else {
  console.log(`\n${bankCode} ${bankName}\n${number}（共 ${number.length} 碼）`);
  if ((await prompt.question('確認寫入？(y/N) ')).trim().toLowerCase() === 'y') {
    await client.commit([client.setWrite('settings/account', { bankCode, bankName, number, updatedAt: new Date() })]);
    console.log('已寫入。');
  } else {
    console.log('已取消，沒有寫入。');
  }
}
prompt.close();
