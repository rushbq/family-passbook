import { FormEvent, ReactNode, useEffect, useRef, useState } from 'react';
import { AppError, cancelPayment, correctPayment, savePayment, toFailure, withdrawThird } from './firebase';
import {
  amountChoices, dateInTaipei, LABEL, money, monthLabel, MonthRecords, parseAmount, PayRecord, previousRecord, Role, shortDate, usualAmount, within24h,
} from './model';

const errorText = (error: unknown) => {
  if (error instanceof AppError && error.code === 'changed') return '資料剛剛有變動，請關掉再看一次。';
  return toFailure(error) === 'bad-link' ? '沒有記成功：連結可能失效，或已超過可以更動的時間。' : '沒有記成功，請確認網路後再按一次。';
};

/** 送出中擋重複點擊；失敗時留在原畫面顯示原因 */
const useSubmit = (onDone: (message: string) => void) => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (task: () => Promise<unknown>, message: string) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await task();
      onDone(message);
    } catch (reason) {
      setError(errorText(reason));
      setBusy(false);
    }
  };
  return { busy, error, setError, submit };
};

function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    if (!dialog.open) dialog.showModal();
  }, []);
  return (
    <dialog ref={ref} aria-labelledby="sheet-title" onClose={onClose} onClick={(event) => { if (event.target === ref.current) onClose(); }}>
      <div className="sheet">
        <div className="sheet-head">
          <h2 id="sheet-title" tabIndex={-1} autoFocus>{title}</h2>
          <button type="button" className="icon" aria-label="關閉" onClick={onClose}>×</button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

function AmountField({ value, onChange, choices, hint = '可以直接改' }: {
  value: string; onChange: (value: string) => void; choices: number[]; hint?: string;
}) {
  return (
    <>
      <label className="amount-field">
        <span>金額（{hint}）</span>
        <input inputMode="numeric" autoComplete="off" value={value} onChange={(event) => onChange(event.target.value)} />
      </label>
      {choices.length > 1 && (
        <div className="choices">
          {choices.map((choice) => (
            <button key={choice} type="button" aria-pressed={parseAmount(value) === choice} onClick={() => onChange(money(choice))}>{money(choice)}</button>
          ))}
        </div>
      )}
    </>
  );
}

const NoteField = ({ value, onChange }: { value: string; onChange: (value: string) => void }) => (
  <label className="field">
    <span>備註或末五碼（可不填）</span>
    <input value={value} maxLength={100} autoComplete="off" onChange={(event) => onChange(event.target.value)} />
  </label>
);

/** 記一筆：自己的金額，以及老一要不要連同老三的一起匯出 */
export function PaySheet({ month, role, records, items, today, onClose, onDone }: {
  month: string; role: Role; records: PayRecord[]; items: MonthRecords; today: string;
  onClose: () => void; onDone: (message: string) => void;
}) {
  const [previous] = useState(() => previousRecord(records, role, month));
  const suggested = previous?.amount ?? usualAmount(role);
  // 打開當下的狀態；之後若有人更動，送出時會被擋下來而不是默默換掉金額
  const [needOwn] = useState(!items[role]);
  const [thirdAmount] = useState(() => (role === 'first' && items.third && !items.third.depositedAt ? items.third.amount : null));
  const [amount, setAmount] = useState(money(suggested));
  const [note, setNote] = useState(previous?.note ?? '');
  const [paidOn, setPaidOn] = useState(today);
  const [withThird, setWithThird] = useState(true);
  const { busy, error, setError, submit } = useSubmit(onDone);

  const own = needOwn ? parseAmount(amount) : 0;
  const third = thirdAmount !== null && (withThird || !needOwn) ? thirdAmount : null;
  const total = (own ?? 0) + (third ?? 0);

  const save = (event: FormEvent) => {
    event.preventDefault();
    if (own === null) return setError('請輸入金額，例如 6500。');
    if (!paidOn || paidOn > dateInTaipei()) return setError('日期請選今天或更早。');
    void submit(
      () => savePayment(month, role, paidOn, needOwn ? { amount: own, note: note.trim(), paidOn } : null, third),
      `記好了，${monthLabel(month)} ${money(total)}`,
    );
  };

  return (
    <Sheet title={`${monthLabel(month)}，${role === 'third' ? '轉給老一' : '匯入戶頭'}`} onClose={onClose}>
      <form onSubmit={save} noValidate>
        {needOwn && (
          <AmountField
            value={amount} onChange={setAmount} choices={amountChoices(role, suggested)}
            hint={previous && `帶入 ${monthLabel(previous.month)}的，可以改`}
          />
        )}
        {needOwn && thirdAmount !== null && (
          <label className="check">
            <input type="checkbox" checked={withThird} onChange={(event) => setWithThird(event.target.checked)} />
            連同老三的 {money(thirdAmount)} 一起匯
          </label>
        )}
        <label className="field">
          <span>轉帳日期</span>
          <input type="date" value={paidOn} max={today} onChange={(event) => setPaidOn(event.target.value)} />
        </label>
        {needOwn && <NoteField value={note} onChange={setNote} />}
        <p className="error" role="alert">{error}</p>
        <button type="submit" className="primary" aria-disabled={busy}>
          {busy ? '記錄中…' : `${role === 'third' ? '我轉了' : '我匯了'}${own === null ? '' : ` ${money(total)}`}`}
          {needOwn && own !== null && third !== null && !busy && <small>我的 {money(own)} + 老三 {money(third)}</small>}
        </button>
      </form>
    </Sheet>
  );
}

const TIME = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei', year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
});

/** 一筆的明細，也是更正與取消的入口 */
export function DetailSheet({ record, items, role, onCorrect, onClose, onDone }: {
  record: PayRecord; items: MonthRecords; role: Role;
  onCorrect: () => void; onClose: () => void; onDone: (message: string) => void;
}) {
  const { busy, error, submit } = useSubmit(onDone);
  const [confirming, setConfirming] = useState(false);
  const own = record.role === role;
  const viaFirst = record.role === 'third';

  const canCancel = own && within24h(record.recordedAt) && !(viaFirst && record.depositedAt);
  const canWithdraw = role === 'first' && viaFirst && record.depositedAt !== null && within24h(record.depositedAt);
  const takesThird = own && role === 'first' && items.third?.depositedAt?.getTime() === record.recordedAt.getTime();

  const rows: [string, string][] = [[viaFirst ? '轉給老一' : '匯入戶頭', shortDate(record.paidOn)]];
  if (viaFirst) rows.push(['老一匯入戶頭', record.depositedOn ? shortDate(record.depositedOn) : '還沒']);
  if (record.note) rows.push(['備註', record.note]);
  rows.push(['記錄時間', TIME.format(record.recordedAt)]);
  if (record.correctedAt) rows.push(['更正時間', TIME.format(record.correctedAt)]);
  if (record.originalAmount !== null) rows.push(['原本記的金額', money(record.originalAmount)]);

  const undo = () => submit(
    () => (canWithdraw ? withdrawThird(record.month) : cancelPayment(record.month, record.role)),
    canWithdraw ? '老三的錢改回待匯' : '已取消這筆',
  );

  return (
    <Sheet title={`${LABEL[record.role]}，${monthLabel(record.month)}`} onClose={onClose}>
      <p className="figure">{money(record.amount)}</p>
      <dl>{rows.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
      <p className="error" role="alert">{error}</p>
      {confirming ? (
        <div className="confirm">
          <p>
            {canWithdraw ? '確定改回「待匯」？' : '確定取消這筆？'}
            {takesThird && '一起匯出的老三那筆也會改回待匯。'}
          </p>
          <button type="button" className="danger" aria-disabled={busy} onClick={undo}>{busy ? '處理中…' : '確定'}</button>
          <button type="button" className="secondary" onClick={() => setConfirming(false)}>不要</button>
        </div>
      ) : (
        <div className="buttons">
          {own && <button type="button" className="secondary" onClick={onCorrect}>更正金額或備註</button>}
          {(canCancel || canWithdraw) && (
            <button type="button" className="secondary" onClick={() => setConfirming(true)}>{canWithdraw ? '其實還沒匯' : '按錯了，取消這筆'}</button>
          )}
        </div>
      )}
    </Sheet>
  );
}

export function CorrectSheet({ record, onClose, onDone }: { record: PayRecord; onClose: () => void; onDone: (message: string) => void }) {
  const [amount, setAmount] = useState(money(record.amount));
  const [note, setNote] = useState(record.note);
  const { busy, error, setError, submit } = useSubmit(onDone);

  const save = (event: FormEvent) => {
    event.preventDefault();
    const next = parseAmount(amount);
    if (next === null) return setError('請輸入金額，例如 6500。');
    if (next === record.amount && note.trim() === record.note) return onClose();
    void submit(() => correctPayment(record.month, record.role, next, note.trim()), '已更正');
  };

  return (
    <Sheet title={`更正 ${monthLabel(record.month)}`} onClose={onClose}>
      <form onSubmit={save} noValidate>
        <AmountField value={amount} onChange={setAmount} choices={[]} />
        <NoteField value={note} onChange={setNote} />
        <p className="muted">改金額後，明細會保留原本記的金額。</p>
        <p className="error" role="alert">{error}</p>
        <button type="submit" className="primary" aria-disabled={busy}>{busy ? '儲存中…' : '儲存更正'}</button>
      </form>
    </Sheet>
  );
}
