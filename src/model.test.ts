import { describe, expect, it } from 'vitest';
import {
  amountChoices, dateInTaipei, depositedTotal, inMonth, maskNumber, monthsToShow, parseAmount, PayRecord, previousRecord, Role, shareText, shiftMonth, within24h,
} from './model';

const record = (month: string, role: Role, amount: number, deposited = true): PayRecord => ({
  month, role, amount, note: '', paidOn: `${month}-05`, recordedAt: new Date(),
  depositedOn: deposited ? `${month}-05` : null, depositedAt: deposited ? new Date() : null,
  originalAmount: null, correctedAt: null,
});

describe('金額', () => {
  it('已匯入只計算進戶頭的錢', () => {
    const records = [record('2026-12', 'second', 6500), record('2026-12', 'third', 4500, false), record('2026-11', 'first', 8000)];
    expect(depositedTotal(inMonth(records, '2026-12'))).toBe(6500);
  });
  it('找到這個月之前最近一次的紀錄', () => {
    const records = [record('2026-10', 'third', 4000), record('2026-11', 'third', 5000), record('2026-12', 'third', 1)];
    expect(previousRecord(records, 'third', '2026-12')?.amount).toBe(5000);
    expect(previousRecord(records, 'second', '2026-12')).toBeUndefined();
  });
  it('上次金額不在常用選項時補進去', () => {
    expect(amountChoices('second', 6200)).toEqual([5000, 6000, 6200, 7000]);
    expect(amountChoices('second', 6000)).toEqual([5000, 6000, 7000]);
  });
  it('只接受正整數', () => {
    expect(parseAmount('12,500')).toBe(12500);
    for (const text of ['', '0', '-1', '1.5', 'abc', '1000000']) expect(parseAmount(text)).toBeNull();
  });
});

it('帳號只露末 3 碼', () => expect(maskNumber('12345678901234')).toBe('***********234'));

describe('分享文字', () => {
  const items = (thirdDeposited: boolean) => inMonth([
    record('2026-12', 'first', 8000), record('2026-12', 'second', 6000), record('2026-12', 'third', 4000, thirdDeposited),
  ], '2026-12');

  it('依身分寫出自己做的事', () => {
    expect(shareText('2026-12', 'second', items(true))).toBe('12 月的錢我匯好了');
    expect(shareText('2026-12', 'third', items(true))).toBe('12 月的錢我轉給老一了');
  });
  it('老一匯出老三的錢後才會提到老三', () => {
    expect(shareText('2026-12', 'first', items(true))).toBe('12 月的錢我匯好了（含老三的）');
    expect(shareText('2026-12', 'first', items(false))).toBe('12 月的錢我匯好了');
  });
  it('自己還沒記就沒有內容', () => expect(shareText('2026-12', 'first', {})).toBeNull());
});

describe('月份與日期', () => {
  it('跨年加減', () => {
    expect(shiftMonth('2027-01', -1)).toBe('2026-12');
    expect(shiftMonth('2026-12', 1)).toBe('2027-01');
  });
  it('列出第一筆到本月，中間沒記的月份也要出現', () => {
    expect(monthsToShow([record('2026-11', 'first', 1)], '2027-01')).toEqual(['2027-01', '2026-12', '2026-11']);
    expect(monthsToShow([], '2026-12')).toEqual(['2026-12']);
  });
  it('以台灣時間換日', () => expect(dateInTaipei(new Date('2026-12-31T16:30:00Z'))).toBe('2027-01-01'));
  it('24 小時的界線', () => {
    const now = Date.now();
    expect(within24h(new Date(now - 86_399_000), now)).toBe(true);
    expect(within24h(new Date(now - 86_400_000), now)).toBe(false);
  });
});
