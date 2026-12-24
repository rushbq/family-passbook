# 家用存摺

三個人每月固定轉帳到同一個戶頭的簡單記錄。老二自己匯；老三轉給老一，老一再一起匯。
手機版為主，React + Vite 部署在 GitHub Pages，資料放 Firebase（匿名登入 + Firestore）。

這是各自回報的記錄，不會跟銀行對帳。

## 怎麼用

- 每人一條專屬連結，點開就知道是誰。連結可以重複使用，建議存在 LINE 或加到手機主畫面。
- 每月按一次按鈕，確認金額即可。金額和末五碼（備註）會自動帶入上次記的。
- 首頁有匯款戶頭，帳號預設只露末 3 碼，按「顯示」才看得到完整。遮住時按「複製帳號」，複製到的也是完整帳號。
- 記好後可以按「傳到 LINE」，選群組送出寫好的文字（手機版 LINE 才支援）。訊息不含金額、帳號與專屬連結。
- 老三記完是「待匯」，老一匯出後才會蓋紅章。紅章代表錢已進戶頭。
- 按錯：24 小時內可以取消。之後只能更正，明細會保留原本記的金額。
- 忘了記：用月份旁的 ‹ 回到那個月補記。轉帳日期可以改，但記錄時間由伺服器寫入。

**連結就是身分**，拿到的人就能用那個身分記錄。外洩時換一條，舊的立即失效（見下方）。

## 第一次設定

1. 在 [Firebase Console](https://console.firebase.google.com/) 建立**新的**專案（不要跟 LFtime 共用，權限規則會互相覆蓋）。
2. Authentication → Sign-in method 啟用 **Anonymous**。
3. 建立 Cloud Firestore，區域選 `asia-east1`，以正式版模式開始。
4. 新增 Web App，把設定填進 `.env` 的四個欄位。這些是前端公開設定，可以進版控。
5. 把專案 ID 填進 `.firebaserc`：

   ```json
   { "projects": { "default": "你的專案 ID" } }
   ```

6. 登入、部署規則、產生連結：

   ```powershell
   npx firebase-tools@15.30.1 login
   npm run deploy:rules
   npm run setup:invites -- --apply
   npm run setup:account
   ```

   `setup:account` 會依提示詢問銀行代碼、名稱與帳號。要換戶頭時重跑一次。
   帳號只存在 Firestore，**不要寫進程式或 `.env`**，因為 repo 是公開的。

7. 在 GitHub 建立公開 repo `family-passbook`、設好 remote 後，執行 `npm run deploy`。
   第一次要到 repo 的 Settings → Pages，把來源設為 `gh-pages` 分支。

repo 名稱若不同，要一起改 `vite.config.ts` 的 `base`、`package.json` 的 `homepage`，以及 `scripts/setup-invites.mjs` 的網址。

## 連結管理

```powershell
npm run setup:invites                            # 查看目前三條連結
npm run setup:invites -- --apply --renew=third   # 換新老三的（first／second／third）
```

出現「登入已過期」時，先執行 `npx firebase-tools@15.30.1 projects:list` 更新登入狀態。

## 開發

```powershell
npm run emulator        # 終端機 1：本機 Firebase（Java 21+）
npm run seed:emulator   # 終端機 2：寫入測試資料並印出三條測試連結
npm run dev:emulator    # 終端機 2：啟動前端
npm test                # 金額、月份等邏輯
npm run test:rules      # 權限規則（先關掉上面的模擬器，連接埠相同）
```

firebase-tools 釘在 15.30.1，因為 16 版要求 Java 25。

## 資料

| 路徑 | 內容 | 誰能讀 | 誰能寫 |
|---|---|---|---|
| `invites/{邀請碼}` | 身分、是否有效 | 知道完整邀請碼的人 | 只有腳本 |
| `members/{uid}` | 這台裝置的身分 | 本人 | 本人，需有效邀請 |
| `settings/account` | 匯款戶頭 | 三人 | 只有腳本 |
| `records/{YYYY-MM}_{身分}` | 金額、日期、備註、匯入狀態 | 三人 | 本人；老三的匯入狀態由老一寫 |

身分代號：`first` 老一、`second` 老二、`third` 老三。

兩個刻意的做法：

- 邀請碼留在網址上，而且不放 manifest。iPhone 的 Safari 可能清掉久未使用網站的登入狀態，圖示保留完整連結才能重新確認身分。
- 登入狀態只存 IndexedDB，不使用 `localStorage`。
