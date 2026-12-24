/** Firestore Rules 測試，需要 Java 11+：npm run test:rules */
import fs from 'node:fs';
import path from 'node:path';
import { assertFails, assertSucceeds, initializeTestEnvironment, RulesTestEnvironment } from '@firebase/rules-unit-testing';
import {
  collection, deleteDoc, doc, Firestore, getDoc, getDocs, serverTimestamp, setDoc, Timestamp, updateDoc, writeBatch,
} from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

let env: RulesTestEnvironment;
const db = (uid?: string) => (uid ? env.authenticatedContext(uid) : env.unauthenticatedContext()).firestore() as unknown as Firestore;
const asAdmin = (task: (admin: Firestore) => Promise<unknown>) =>
  env.withSecurityRulesDisabled(async (context) => { await task(context.firestore() as unknown as Firestore); });

const hoursAgo = (hours: number) => Timestamp.fromMillis(Date.now() - hours * 3_600_000);
const ID = (role: string) => `records/2026-12_${role}`;

/** 前端送出的新紀錄 */
const fresh = (role: string, extra: Record<string, unknown> = {}) => ({
  month: '2026-12', role, amount: 4500, note: '', paidOn: '2026-12-06', recordedAt: serverTimestamp(),
  depositedOn: role === 'third' ? null : '2026-12-06',
  depositedAt: role === 'third' ? null : serverTimestamp(),
  originalAmount: null, correctedAt: null, ...extra,
});
/** 已存在的紀錄 */
const seed = (role: string, extra: Record<string, unknown> = {}) => asAdmin((admin) => setDoc(doc(admin, ID(role)), {
  ...fresh(role), recordedAt: hoursAgo(1), depositedAt: role === 'third' ? null : hoursAgo(1), ...extra,
}));
const member = (role: string, inviteId = `invite-${role}`) => ({ role, inviteId, joinedAt: serverTimestamp() });

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-family-passbook-rules',
    firestore: { rules: fs.readFileSync(path.resolve('firestore.rules'), 'utf8') },
  });
});
afterAll(() => env.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  await asAdmin(async (admin) => {
    for (const role of ['first', 'second', 'third']) {
      await setDoc(doc(admin, `invites/invite-${role}`), { role, active: true });
      await setDoc(doc(admin, `members/${role}`), member(role));
    }
    await setDoc(doc(admin, 'invites/invite-old'), { role: 'third', active: false });
  });
});

describe('邀請與身分', () => {
  it('有效邀請可以取得對應身分', () => assertSucceeds(setDoc(doc(db('new'), 'members/new'), member('second'))));
  it('不能用別人的身分、停用或不存在的邀請', async () => {
    await assertFails(setDoc(doc(db('new'), 'members/new'), member('first', 'invite-third')));
    await assertFails(setDoc(doc(db('new'), 'members/new'), member('third', 'invite-old')));
    await assertFails(setDoc(doc(db('new'), 'members/new'), member('third', 'nope')));
    await assertFails(setDoc(doc(db('new'), 'members/other'), member('third')));
  });
  it('邀請碼不能列出，也不能由前端建立', async () => {
    await assertFails(getDocs(collection(db('first'), 'invites')));
    await assertFails(getDoc(doc(db(), 'invites/invite-first')));
    await assertFails(setDoc(doc(db('first'), 'invites/mine'), { role: 'first', active: true }));
  });
});

describe('讀取', () => {
  it('三人都能看全部紀錄', async () => {
    await seed('second');
    for (const role of ['first', 'second', 'third']) await assertSucceeds(getDocs(collection(db(role), 'records')));
  });
  it('外人與邀請被停用的裝置看不到', async () => {
    await seed('second');
    await assertFails(getDocs(collection(db(), 'records')));
    await assertFails(getDocs(collection(db('stranger'), 'records')));
    await asAdmin((admin) => updateDoc(doc(admin, 'invites/invite-third'), { active: false }));
    await assertFails(getDocs(collection(db('third'), 'records')));
  });
});

describe('匯款戶頭', () => {
  const account = { bankCode: '000', bankName: '測試銀行', number: '12345678901234' };
  it('只有三人看得到', async () => {
    await asAdmin((admin) => setDoc(doc(admin, 'settings/account'), account));
    for (const role of ['first', 'second', 'third']) await assertSucceeds(getDoc(doc(db(role), 'settings/account')));
    await assertFails(getDoc(doc(db(), 'settings/account')));
    await assertFails(getDoc(doc(db('stranger'), 'settings/account')));
  });
  it('任何人都不能從前端改', async () => {
    await assertFails(setDoc(doc(db('first'), 'settings/account'), account));
    await asAdmin((admin) => setDoc(doc(admin, 'settings/account'), account));
    await assertFails(updateDoc(doc(db('first'), 'settings/account'), { number: '99999999999999' }));
    await assertFails(deleteDoc(doc(db('first'), 'settings/account')));
  });
});

describe('記一筆', () => {
  it('只能記自己的', async () => {
    await assertSucceeds(setDoc(doc(db('third'), ID('third')), fresh('third')));
    await assertSucceeds(setDoc(doc(db('second'), ID('second')), fresh('second')));
    await assertFails(setDoc(doc(db('second'), ID('first')), fresh('first')));
    await assertFails(setDoc(doc(db('stranger'), ID('first')), fresh('first')));
  });
  it('老三不能自己標記已匯入', () => assertFails(setDoc(doc(db('third'), ID('third')),
    fresh('third', { depositedOn: '2026-12-06', depositedAt: serverTimestamp() }))));
  it('擋掉不合理的內容', async () => {
    const bad = [
      { amount: 0 }, { amount: 1.5 }, { amount: '4500' }, { amount: 1_000_000 }, { note: 'x'.repeat(101) },
      { paidOn: '2026-13-01', depositedOn: '2026-13-01' }, { recordedAt: hoursAgo(48) }, { originalAmount: 1 },
      { month: '2026-11' }, { extra: true },
    ];
    for (const extra of bad) await assertFails(setDoc(doc(db('second'), ID('second')), fresh('second', extra)));
  });
});

describe('更正', () => {
  const change = (role: string, target: string, data: Record<string, unknown>) =>
    updateDoc(doc(db(role), ID(target)), { correctedAt: serverTimestamp(), ...data });

  it('改金額必須保留最初金額，第二次更正也不變', async () => {
    await seed('second');
    await assertFails(change('second', 'second', { amount: 6000 }));
    await assertFails(change('second', 'second', { amount: 6000, originalAmount: 6000 }));
    await assertSucceeds(change('second', 'second', { amount: 6000, originalAmount: 4500 }));
    await assertFails(change('second', 'second', { amount: 7000, originalAmount: 6000 }));
    await assertSucceeds(change('second', 'second', { amount: 7000 }));
  });
  it('只改備註不需要原金額', async () => {
    await seed('second');
    await assertSucceeds(change('second', 'second', { note: '12345' }));
  });
  it('不能改別人的，也不能改日期與記錄時間', async () => {
    await seed('second');
    await seed('third');
    await assertFails(change('first', 'second', { amount: 1, originalAmount: 4500 }));
    await assertFails(change('first', 'third', { amount: 1, originalAmount: 4500 }));
    await assertFails(change('second', 'second', { recordedAt: serverTimestamp() }));
    await assertFails(change('second', 'second', { paidOn: '2026-12-01' }));
  });
});

describe('老一匯出老三的錢', () => {
  const deposit = { depositedOn: '2026-12-07', depositedAt: serverTimestamp() };
  const withdraw = { depositedOn: null, depositedAt: null };

  it('可以和自己的一起記，兩筆時間相同', async () => {
    await seed('third');
    const first = db('first');
    const batch = writeBatch(first);
    batch.set(doc(first, ID('first')), fresh('first', { amount: 8000 }));
    batch.update(doc(first, ID('third')), deposit);
    await assertSucceeds(batch.commit());
    const [own, third] = await Promise.all([getDoc(doc(first, ID('first'))), getDoc(doc(first, ID('third')))]);
    expect(own.data()?.recordedAt.isEqual(third.data()?.depositedAt)).toBe(true);
  });
  it('只有老一能標記，且不能順便改金額', async () => {
    await seed('third');
    await assertFails(updateDoc(doc(db('second'), ID('third')), deposit));
    await assertFails(updateDoc(doc(db('third'), ID('third')), deposit));
    await assertFails(updateDoc(doc(db('first'), ID('third')), { ...deposit, amount: 1 }));
  });
  it('24 小時內可收回，之後不行', async () => {
    await seed('third', { depositedOn: '2026-12-07', depositedAt: hoursAgo(2) });
    await assertSucceeds(updateDoc(doc(db('first'), ID('third')), withdraw));
    await seed('third', { depositedOn: '2026-12-07', depositedAt: hoursAgo(25) });
    await assertFails(updateDoc(doc(db('first'), ID('third')), withdraw));
  });
});

describe('取消', () => {
  it('24 小時內可取消自己的', async () => {
    await seed('second');
    await seed('third');
    await assertFails(deleteDoc(doc(db('first'), ID('second'))));
    await assertSucceeds(deleteDoc(doc(db('second'), ID('second'))));
    await assertSucceeds(deleteDoc(doc(db('third'), ID('third'))));
  });
  it('超過 24 小時，或老三的錢已匯出，就不能取消', async () => {
    await seed('second', { recordedAt: hoursAgo(25) });
    await seed('third', { depositedOn: '2026-12-07', depositedAt: hoursAgo(0) });
    await assertFails(deleteDoc(doc(db('second'), ID('second'))));
    await assertFails(deleteDoc(doc(db('third'), ID('third'))));
  });
});
