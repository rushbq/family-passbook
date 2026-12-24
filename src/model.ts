export type Role = 'first' | 'second' | 'third';

export const ROLES: Role[] = ['first', 'second', 'third'];
export const LABEL: Record<Role, string> = { first: '老一', second: '老二', third: '老三' };

/** 常用金額；第一次使用時帶入 usual，之後帶入上次記的金額 */
const AMOUNTS: Record<Role, { usual: number; choices: number[] }> = {
  first: { usual: 8000, choices: [7000, 8000, 9000] },
  second: { usual: 6000, choices: [5000, 6000, 7000] },
  third: { usual: 4000, choices: [3000, 4000, 5000] },
};

export interface PayRecord {
  month: string;
  role: Role;
  amount: number;
  note: string;
  /** 使用者填的轉帳日期 YYYY-MM-DD；recordedAt 才是伺服器寫入的記錄時間 */
  paidOn: string;
  recordedAt: Date;
  /** 匯入戶頭的日期；老三的由老一填，未匯出時為 null */
  depositedOn: string | null;
  depositedAt: Date | null;
  /** 更正過金額時，保留最初記的金額 */
  originalAmount: number | null;
  correctedAt: Date | null;
}

export interface Account {
  bankCode: string;
  bankName: string;
  number: string;
}

/** 只露末 3 碼，其餘以星號遮住 */
export const maskNumber = (number: string) => '*'.repeat(Math.max(number.length - 3, 0)) + number.slice(-3);

export type MonthRecords = Partial<Record<Role, PayRecord>>;

export const recordId = (month: string, role: Role) => `${month}_${role}`;

export const inMonth = (records: PayRecord[], month: string): MonthRecords =>
  Object.fromEntries(records.filter((item) => item.month === month).map((item) => [item.role, item]));

export const depositedTotal = (month: MonthRecords) =>
  ROLES.reduce((sum, role) => sum + (month[role]?.depositedAt ? month[role].amount : 0), 0);

/** 這個月之前最近一次的紀錄，用來帶入金額與末五碼 */
export const previousRecord = (records: PayRecord[], role: Role, month: string): PayRecord | undefined =>
  records
    .filter((item) => item.role === role && item.month < month)
    .sort((a, b) => b.month.localeCompare(a.month))[0];

export const usualAmount = (role: Role) => AMOUNTS[role].usual;

export const amountChoices = (role: Role, suggested: number) =>
  [...new Set([...AMOUNTS[role].choices, suggested])].sort((a, b) => a - b);

/** 只接受 1～999999 的整數，可含千分位逗號；不合格回傳 null */
export const parseAmount = (text: string) => {
  const digits = text.replace(/[,\s]/g, '');
  const amount = /^\d{1,6}$/.test(digits) ? Number(digits) : 0;
  return amount > 0 ? amount : null;
};

/** 以台灣時間為準的日期 YYYY-MM-DD */
export const dateInTaipei = (date = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(date);

export const shiftMonth = (month: string, offset: number) => {
  const [year, value] = month.split('-').map(Number);
  const index = year * 12 + value - 1 + offset;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`;
};

/** 從第一筆紀錄的月份到本月，新的在前 */
export const monthsToShow = (records: PayRecord[], current: string) => {
  const earliest = records.reduce((min, item) => (item.month < min ? item.month : min), current);
  const months: string[] = [];
  for (let month = current; month >= earliest; month = shiftMonth(month, -1)) months.push(month);
  return months;
};

const DAY = 24 * 60 * 60 * 1000;
export const within24h = (time: Date, now = Date.now()) => now - time.getTime() < DAY;

export const money = (amount: number) => amount.toLocaleString('en-US');
export const monthLabel = (month: string) => `${Number(month.slice(5))} 月`;
/** 分享到 LINE 群組的文字；不放金額、帳號與專屬連結。自己還沒記就沒有內容 */
export const shareText = (month: string, role: Role, items: MonthRecords) => {
  if (!items[role]) return null;
  if (role === 'third') return `${monthLabel(month)}的錢我轉給老一了`;
  return `${monthLabel(month)}的錢我匯好了${role === 'first' && items.third?.depositedAt ? '（含老三的）' : ''}`;
};

/** 只有手機版 LINE 支援；會開啟選擇好友或群組的畫面，由使用者自己送出 */
export const lineShareUrl = (text: string) => `https://line.me/R/share?text=${encodeURIComponent(text)}`;

export const shortDate = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8))}`;
