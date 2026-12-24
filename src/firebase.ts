import { initializeApp } from 'firebase/app';
import {
  connectAuthEmulator, indexedDBLocalPersistence, initializeAuth, inMemoryPersistence, signInAnonymously,
} from 'firebase/auth';
import {
  collection, connectFirestoreEmulator, doc, Firestore, getDoc, getFirestore, onSnapshot, runTransaction,
  serverTimestamp, setDoc, Timestamp,
} from 'firebase/firestore';
import { Account, PayRecord, recordId, Role } from './model';

export type Failure = 'config' | 'no-link' | 'bad-link' | 'network' | 'changed';

export class AppError extends Error {
  constructor(readonly code: Failure) {
    super(code);
  }
}

const env = import.meta.env;
const config = {
  apiKey: env.VITE_FIREBASE_API_KEY,
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: env.VITE_FIREBASE_PROJECT_ID,
  appId: env.VITE_FIREBASE_APP_ID,
};
const useEmulator = env.VITE_USE_EMULATOR === 'true';

const codeOf = (error: unknown) => (error as { code?: string }).code;

export const toFailure = (error: unknown): Failure => {
  if (error instanceof AppError) return error.code;
  console.error(error);
  return codeOf(error) === 'permission-denied' ? 'bad-link' : 'network';
};

/** 專屬連結 #/k/<邀請碼>。邀請碼留在網址上：加到主畫面後每次都能重新確認身分，不必存進 localStorage */
export const inviteFromUrl = () => window.location.hash.match(/^#\/k\/([A-Za-z0-9_-]{20,128})$/)?.[1] ?? null;

let db: Firestore;
let connecting: Promise<Role> | null = null;

const start = async (): Promise<Role> => {
  if (Object.values(config).some((value) => !value)) throw new AppError('config');

  const app = initializeApp(config);
  // 不用預設的 getAuth()：它在 IndexedDB 不可用時會退回 localStorage
  const auth = initializeAuth(app, { persistence: [indexedDBLocalPersistence, inMemoryPersistence] });
  if (useEmulator) connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });

  await auth.authStateReady();
  const inviteId = inviteFromUrl();
  if (!inviteId && !auth.currentUser) throw new AppError('no-link');
  // 先登入再建立 Firestore，否則第一次連線可能不帶憑證
  const user = auth.currentUser ?? (await signInAnonymously(auth)).user;
  await user.getIdToken();
  db = getFirestore(app);
  if (useEmulator) connectFirestoreEmulator(db, '127.0.0.1', 8080);

  const memberRef = doc(db, 'members', user.uid);
  const member = (await getDoc(memberRef)).data();
  if (!inviteId) {
    if (!member) throw new AppError('no-link');
    return member.role;
  }
  const invite = (await getDoc(doc(db, 'invites', inviteId))).data();
  if (!invite?.active) throw new AppError('bad-link');
  if (member?.inviteId !== inviteId) {
    await setDoc(memberRef, { role: invite.role, inviteId, joinedAt: serverTimestamp() });
  }
  return invite.role;
};

/** 失敗後由使用者重新整理頁面再試，所以整頁只連一次 */
export const connect = () => (connecting ??= start());

const toDate = (value: Timestamp | null) => value?.toDate() ?? null;

/** 斷線時 Firestore 會先給空的快取，不能當成「都沒記」，所以連同 fromCache 一起回報 */
export const watchRecords = (
  onData: (records: PayRecord[], fromCache: boolean) => void,
  onError: (failure: Failure) => void,
) => onSnapshot(collection(db, 'records'), { includeMetadataChanges: true }, (snapshot) => {
  onData(snapshot.docs.map((item) => {
    const data = item.data();
    return {
      ...data,
      recordedAt: data.recordedAt.toDate(),
      depositedAt: toDate(data.depositedAt),
      correctedAt: toDate(data.correctedAt),
    } as PayRecord;
  }), snapshot.metadata.fromCache);
}, (error) => onError(toFailure(error)));

export const watchAccount = (onData: (account: Account | null) => void, onError: (failure: Failure) => void) =>
  onSnapshot(doc(db, 'settings', 'account'),
    (snapshot) => onData((snapshot.data() as Account | undefined) ?? null),
    (error) => onError(toFailure(error)));

const refOf = (month: string, role: Role) => doc(db, 'records', recordId(month, role));

export interface Entry {
  amount: number;
  note: string;
  paidOn: string;
}

/*
 * 寫入都用 transaction：離線時會直接失敗，不會讓人以為記好了；
 * 也能確認畫面上看到的內容在按下去之前沒有被改過。
 */

/**
 * 記自己的一筆（entry），以及／或老一把老三的錢匯出（thirdAmount 是畫面上看到的金額）。
 */
export const savePayment = (month: string, role: Role, paidOn: string, entry: Entry | null, thirdAmount: number | null) =>
  runTransaction(db, async (transaction) => {
    const ownRef = refOf(month, role);
    const thirdRef = refOf(month, 'third');
    if (entry && (await transaction.get(ownRef)).exists()) throw new AppError('changed');
    if (thirdAmount !== null) {
      const third = (await transaction.get(thirdRef)).data();
      if (!third || third.depositedAt || third.amount !== thirdAmount) throw new AppError('changed');
    }
    if (entry) {
      const viaFirst = role === 'third';
      transaction.set(ownRef, {
        month, role, ...entry,
        recordedAt: serverTimestamp(),
        depositedOn: viaFirst ? null : entry.paidOn,
        depositedAt: viaFirst ? null : serverTimestamp(),
        originalAmount: null,
        correctedAt: null,
      });
    }
    if (thirdAmount !== null) transaction.update(thirdRef, { depositedOn: paidOn, depositedAt: serverTimestamp() });
  });

export const correctPayment = (month: string, role: Role, amount: number, note: string) =>
  runTransaction(db, async (transaction) => {
    const ref = refOf(month, role);
    const before = (await transaction.get(ref)).data();
    if (!before) throw new AppError('changed');
    transaction.update(ref, {
      amount, note,
      originalAmount: amount !== before.amount && before.originalAmount === null ? before.amount : before.originalAmount,
      correctedAt: serverTimestamp(),
    });
  });

const WITHDRAWN = { depositedOn: null, depositedAt: null };

/** 取消自己的一筆；老一取消時，同一次匯出的老三也一起退回待匯 */
export const cancelPayment = (month: string, role: Role) =>
  runTransaction(db, async (transaction) => {
    const ref = refOf(month, role);
    const own = (await transaction.get(ref)).data();
    if (!own) throw new AppError('changed');
    if (role === 'first') {
      const thirdRef = refOf(month, 'third');
      const third = (await transaction.get(thirdRef)).data();
      if (third?.depositedAt?.isEqual(own.recordedAt)) transaction.update(thirdRef, WITHDRAWN);
    }
    transaction.delete(ref);
  });

/** 老一單獨收回「老三已匯出」 */
export const withdrawThird = (month: string) =>
  runTransaction(db, async (transaction) => { transaction.update(refOf(month, 'third'), WITHDRAWN); });
