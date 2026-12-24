import { useEffect, useState } from 'react';
import { connect, Failure, toFailure, watchAccount, watchRecords } from './firebase';
import {
  Account, dateInTaipei, depositedTotal, inMonth, LABEL, lineShareUrl, maskNumber, money, monthLabel, MonthRecords, monthsToShow, PayRecord, Role, ROLES,
  shareText, shiftMonth, shortDate,
} from './model';
import { CorrectSheet, DetailSheet, PaySheet } from './sheets';

const FAILURES: Record<Failure, { title: string; hint: string }> = {
  config: { title: '尚未設定 Firebase', hint: '請把 Web App 設定填進 .env 後重新部署。' },
  'no-link': { title: '請用你的專屬連結打開', hint: '到 LINE 找之前收到的那條連結，點開就會知道你是誰。' },
  'bad-link': { title: '這條連結不能用了', hint: '可能已經換新，請跟家人要新的連結。' },
  network: { title: '連不上資料', hint: '請確認網路後再試一次。' },
  changed: { title: '資料剛剛有變動', hint: '請重新整理後再試一次。' },
};

type Sheet = { kind: 'pay' } | { kind: 'detail'; role: Role } | { kind: 'correct' };

export default function App() {
  const [role, setRole] = useState<Role | null>(null);
  const [records, setRecords] = useState<PayRecord[] | null>(null);
  const [account, setAccount] = useState<Account | null>(null);
  const [offline, setOffline] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [today, setToday] = useState(() => dateInTaipei());
  const [month, setMonth] = useState(() => today.slice(0, 7));
  const [showYear, setShowYear] = useState(false);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [message, setMessage] = useState('');

  useEffect(() => {
    const stops: (() => void)[] = [];
    let disposed = false;
    connect().then((myRole) => {
      if (disposed) return;
      setRole(myRole);
      stops.push(watchAccount(setAccount, setFailure), watchRecords((next, fromCache) => {
        setOffline(fromCache);
        // 還沒跟伺服器同步過的空清單不是「都沒記」
        setRecords((previous) => (fromCache && !previous ? null : next));
      }, setFailure));
    }).catch((error) => { if (!disposed) setFailure(toFailure(error)); });
    return () => { disposed = true; stops.forEach((stop) => stop()); };
  }, []);

  // 加到主畫面後常駐在背景，隔月再打開時要換到新的月份
  useEffect(() => {
    const refresh = () => {
      const next = dateInTaipei();
      if (document.visibilityState !== 'visible' || next === today) return;
      setToday(next);
      if (next.slice(0, 7) !== today.slice(0, 7)) setMonth(next.slice(0, 7));
    };
    document.addEventListener('visibilitychange', refresh);
    return () => document.removeEventListener('visibilitychange', refresh);
  }, [today]);

  if (failure) return <Notice {...FAILURES[failure]} retry={failure === 'network' || failure === 'changed'} />;
  if (!role || !records) return offline ? <Notice {...FAILURES.network} retry /> : <p className="loading" role="status">載入匯款記錄中…</p>;

  const current = today.slice(0, 7);
  const items = inMonth(records, month);
  const done = (text: string) => { setSheet(null); setMessage(text); };
  const openMonth = (next: string) => { setMonth(next); setShowYear(false); setMessage(''); };

  return (
    <main>
      {offline && <p className="offline" role="status">目前離線，看到的可能不是最新的</p>}
      {showYear
        ? <YearView records={records} current={current} onOpen={openMonth} onBack={() => setShowYear(false)} />
        : (
          <MonthView
            month={month} current={current} role={role} items={items} quiet={message !== ''} account={account}
            onMonth={openMonth} onYear={() => setShowYear(true)}
            onPay={() => setSheet({ kind: 'pay' })}
            onDetail={(target) => setSheet({ kind: 'detail', role: target })}
          />
        )}
      <p className="message" role="status">{showYear ? '' : message}</p>

      {sheet?.kind === 'pay' && (
        <PaySheet month={month} role={role} records={records} items={items} today={today} onClose={() => setSheet(null)} onDone={done} />
      )}
      {sheet?.kind === 'detail' && items[sheet.role] && (
        <DetailSheet
          record={items[sheet.role]!} items={items} role={role}
          onCorrect={() => setSheet({ kind: 'correct' })} onClose={() => setSheet(null)} onDone={done}
        />
      )}
      {sheet?.kind === 'correct' && items[role] && (
        <CorrectSheet record={items[role]!} onClose={() => setSheet(null)} onDone={done} />
      )}
    </main>
  );
}

function Notice({ title, hint, retry }: { title: string; hint: string; retry: boolean }) {
  return (
    <main className="notice" role="alert">
      <span className="stamp large" aria-hidden="true">匯款</span>
      <h1>{title}</h1>
      <p>{hint}</p>
      {retry && <button type="button" className="primary" onClick={() => window.location.reload()}>再試一次</button>}
    </main>
  );
}

const stateOf = (record: PayRecord | undefined, role: Role) => {
  if (!record) return { text: role === 'third' ? '還沒轉' : '還沒匯', stamp: '待匯' };
  if (record.depositedAt) return { text: `${shortDate(record.depositedOn!)} 匯入`, stamp: '已匯' };
  return { text: `${shortDate(record.paidOn)} 給老一`, stamp: '待匯' };
};

/** 自己這個月還要做的事；都做完了就沒有按鈕 */
const nextAction = (role: Role, items: MonthRecords) => {
  const third = role === 'first' && items.third && !items.third.depositedAt ? items.third : null;
  if (!items[role]) {
    if (role === 'third') return { title: '我轉給老一了', hint: '' };
    return { title: '我匯了', hint: third ? `可連同老三的 ${money(third.amount)} 一起記` : '' };
  }
  return third ? { title: `老三的 ${money(third.amount)} 也匯了`, hint: '' } : null;
};

function MonthView({ month, current, role, items, quiet, account, onMonth, onYear, onPay, onDetail }: {
  month: string; current: string; role: Role; items: MonthRecords; quiet: boolean; account: Account | null;
  onMonth: (month: string) => void; onYear: () => void; onPay: () => void; onDetail: (role: Role) => void;
}) {
  const action = nextAction(role, items);
  const share = shareText(month, role, items);
  return (
    <>
      <header>
        <button type="button" className="icon" aria-label="上個月" onClick={() => onMonth(shiftMonth(month, -1))}>‹</button>
        <h1>{month.slice(0, 4)} 年 {monthLabel(month)}</h1>
        <button type="button" className="icon" aria-label="下個月" disabled={month >= current} onClick={() => onMonth(shiftMonth(month, 1))}>›</button>
        <button type="button" className="link" onClick={onYear}>全部紀錄</button>
      </header>

      <section className="total">
        <p className="figure">{money(depositedTotal(items))}</p>
        <p className="muted">已匯入戶頭</p>
      </section>

      {account && <AccountBar account={account} />}

      <ul className="ledger">
        {ROLES.map((item) => {
          const record = items[item];
          const state = stateOf(record, item);
          const content = (
            <>
              <span className="who"><b>{LABEL[item]}{item === role && <i>我</i>}</b><small>{state.text}</small></span>
              <span className="amount">
                {record ? money(record.amount) : '—'}
                {record?.originalAmount != null && <small>有更正</small>}
              </span>
              <span className={record?.depositedAt ? 'stamp' : 'stamp empty'}>{state.stamp}</span>
            </>
          );
          return (
            <li key={item}>
              {record
                ? <button type="button" className="row" onClick={() => onDetail(item)}>{content}</button>
                : <div className="row">{content}</div>}
            </li>
          );
        })}
      </ul>

      <div className="action">
        {action
          ? <button type="button" className="primary" onClick={onPay}>{action.title}{action.hint && <small>{action.hint}</small>}</button>
          : !quiet && <p className="muted">你這個月的部分記好了</p>}
        {share && <a className="secondary" href={lineShareUrl(share)} target="_blank" rel="noreferrer">傳到 LINE</a>}
      </div>
    </>
  );
}

function AccountBar({ account }: { account: Account }) {
  const [result, setResult] = useState('');
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!result) return;
    const timer = setTimeout(() => setResult(''), 4000);
    return () => clearTimeout(timer);
  }, [result]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(account.number);
      setResult('已複製帳號');
    } catch {
      // 部分 App 內建瀏覽器不開放剪貼簿；要手動選取就得先顯示完整帳號
      setVisible(true);
      setResult('這裡不能自動複製，請長按帳號選取');
    }
  };

  return (
    <section className="account" aria-label="匯款戶頭">
      <div>
        <p className="muted" role="status">{result || `${account.bankCode} ${account.bankName}`}</p>
        <p className={visible ? 'number' : 'number masked'}>{visible ? account.number : maskNumber(account.number)}</p>
      </div>
      <button type="button" className="toggle" onClick={() => setVisible(!visible)}>{visible ? '隱藏' : '顯示'}</button>
      <button type="button" className="copy" onClick={copy}>複製帳號</button>
    </section>
  );
}

function YearView({ records, current, onOpen, onBack }: {
  records: PayRecord[]; current: string; onOpen: (month: string) => void; onBack: () => void;
}) {
  const months = monthsToShow(records, current);
  const years = [...new Set(months.map((month) => month.slice(0, 4)))];
  return (
    <>
      <header>
        <button type="button" className="icon" aria-label="回到月份" onClick={onBack}>‹</button>
        <h1>全部紀錄</h1>
      </header>
      {years.map((year) => {
        const inYear = months.filter((month) => month.startsWith(year));
        const total = inYear.reduce((sum, month) => sum + depositedTotal(inMonth(records, month)), 0);
        return (
          <section key={year} className="year">
            <h2>{year} 年<span className="amount">{money(total)}</span></h2>
            <ul className="ledger">
              {inYear.map((month) => {
                const items = inMonth(records, month);
                return (
                  <li key={month}>
                    <button type="button" className="row" onClick={() => onOpen(month)}>
                      <b className="month">{monthLabel(month)}</b>
                      <span className="stamps">
                        {ROLES.map((role) => (
                          <span
                            key={role} role="img" className={items[role]?.depositedAt ? 'stamp small' : 'stamp small empty'}
                            aria-label={`${LABEL[role]}${stateOf(items[role], role).stamp}`}
                          >{LABEL[role][1]}</span>
                        ))}
                      </span>
                      <span className="amount">{money(depositedTotal(items))}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
      <p className="muted foot">紅章代表錢已進戶頭，點月份看明細</p>
    </>
  );
}
