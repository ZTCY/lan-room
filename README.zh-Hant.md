# LAN Room

[English](README.md) · [下載 ZIP](https://github.com/ZTCY/lan-room/releases/latest) · [MIT 授權](LICENSE)

用一台電腦在區域網路建立臨時聊天室。同一網路的成員可以掃 QR Code 或開啟邀請連結，在瀏覽器裡群聊、私聊和傳送檔案。Windows x64 單檔版已內建 Node.js，無須註冊、安裝套件或連接雲端服務。

![LAN Room 的公開聊天室、附件與在線成員](docs/room-zh.png)

## macOS 免安裝版

[下載 LAN Room.app（ZIP）](https://github.com/ZTCY/lan-room/releases/download/v1.1.0/LanRoom-v1.1.0-macos-universal.zip) · [SHA-256 校驗碼](https://github.com/ZTCY/lan-room/releases/download/v1.1.0/LanRoom-v1.1.0-macos-universal.zip.sha256)

適用於 macOS 13.5 或以上的 Apple Silicon 與 Intel Mac。解壓後雙擊 **LAN Room.app**，程式會用內建的 Node.js 啟動服務，在預設瀏覽器開啟建房頁面。從選單列的 **LAN Room** 可重新開啟頁面或結束房間。

此版本只有臨時簽章，未使用 Apple Developer ID 簽署或經 Apple 公證，首次開啟可能被 Gatekeeper 攔截。[Mac 版建置與測試說明](tools/macos/README.md)。

## Windows x64 免安裝版

[下載 LanRoom-v1.1.0-windows-x64.exe](https://github.com/ZTCY/lan-room/releases/download/v1.1.0/LanRoom-v1.1.0-windows-x64.exe) · [SHA-256 校驗碼](https://github.com/ZTCY/lan-room/releases/download/v1.1.0/LanRoom-v1.1.0-windows-x64.exe.sha256)

雙擊 EXE 並保持終端機開啟。程式預設開放區網使用，若 8788 已被占用，會自動選擇可用連接埠。瀏覽器會自動開啟建房頁面，若未開啟，可複製終端機顯示的第一個網址。接著從下方第 2 步開始。

EXE 尚未簽署，Windows 可能顯示未知發行者提示。可在 PowerShell 使用 `Get-FileHash` 比對 SHA-256 校驗碼。僅供本機測試時加上 `--local` 參數。

## 從原始碼開房與加入

請在主機安裝 **Node.js 24**，完整解壓縮後啟動。

| 平台 | 開放給區網成員 | 限本機試用 |
| --- | --- | --- |
| Windows | 雙擊 `Start-LAN.cmd` | 雙擊 `Start-Local.cmd` |
| macOS / Linux | `HOST=0.0.0.0 node server.mjs` | `node server.mjs` |

1. 保持終端機開啟。在主機瀏覽器進入 [localhost:8788/room](http://localhost:8788/room)。
2. 填寫暱稱，可選填四位數 PIN。留空等同 `0000`，知道網址的人只需輸入暱稱即可加入。
3. 按「建立房間」。手機可以掃 QR Code，電腦可以用「複製邀請連結」。連結不含 PIN，自訂 PIN 請另外告知。左上角邀請圖示可重新開啟面板。
4. 點選成員名稱開始私聊。用「＋」、拖放或貼上選取附件。Enter 傳送，Shift+Enter 換行。手機從右上角開啟成員列表。

**只在可信任的區網使用。** 區網模式會監聽所有 IPv4 介面，包括 VPN。HTTP 傳輸未加密，主機管理者能接觸私聊及附件。請勿將連接埠開放到網際網路，或傳送敏感資料。

## 房間管理

- 房主可在右上角修改 PIN。已加入的成員會保持連線。電源鍵可退出聊天室，只有房主可在二次確認後結束房間。
- 身分綁定瀏覽器 Cookie。同一設定檔的分頁會一起退出。若要保留房主權限，請沿用相同瀏覽器、網址及 Cookie。關閉分頁不會結束房間。
- 登入頁右上角或聊天室側欄底部可切換繁中與英文。語言設定會保留，訊息、暱稱及檔名維持原樣。
- 每次開房最多 100 個身分，含離線成員。每段對話只保留最近 500 則訊息，每則上限 5,000 個 UTF-16 單位。新成員可以閱讀現存公開訊息。

## 檔案與續傳

上傳每段 4 MiB，支援暫停、繼續、取消和斷線重試。請保持分頁及主機運行。閒置約 30 分鐘後，未完成的上傳會過期。重新整理或關閉分頁後需要重傳。進度、速度及剩餘時間為估算，下載顯示主機送出的進度，最終儲存狀態請看瀏覽器。能否續傳下載也取決於瀏覽器的 HTTP Range 支援和附件是否仍存在。

每則訊息可附一個非空檔案，單檔上限 1 GiB。公開與私聊共用 2 GiB 容量。新檔完整傳送後若超過上限，系統會按完成順序移除最早的附件，直到使用量降至 80% 或以下，保留文字。傳輸中另需最多 1 GiB 暫存，建議預留至少 3 GiB。

房主可透過邀請面板查看暫存目錄。按「清理緩存」並確認會清除本房間所有公開及私聊附件，保留文字。訊息移出 500 則紀錄時，附件也會移除。關房或按 Ctrl+C 會清空記憶體並嘗試移除暫存目錄。異常關閉可能留下檔案。已下載的副本由接收者保管。

## 連線排查

其他裝置請用邀請連結，localhost 只會指向裝置自己。若有多個網址，選擇與對方同一網段的 IPv4 位址。檢查私人網路防火牆及 Wi-Fi 用戶端隔離設定。請直接使用主機位址，避免網域別名或反向代理。若連接埠已被使用，可先停止舊服務，或在執行 `node server.mjs` 前設定 `PORT`。

開發測試可執行 `node --test`。另見[架構與測試說明](docs/architecture.md)及[第三方授權](THIRD_PARTY_NOTICES.md)。
