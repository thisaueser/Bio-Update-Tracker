// ==UserScript==
// @name         Bio Update Tracker
// @name:zh      bio更新检测
// @namespace    https://www.bondageprojects.com/
// @version      1.0.6
// @description  （重要提示：需要启用 WCE 的 “保存并浏览已知的个人资料（需要刷新）” 选项）自动提醒查看bio的更新，并高亮显示变化部分
// @author       Wuhu
// @match        https://bondageprojects.elementfx.com/*
// @match        https://www.bondageprojects.elementfx.com/*
// @match        https://bondage-europe.com/*
// @match        https://www.bondage-europe.com/*
// @match        https://bondage-asia.com/*
// @match        https://www.bondage-asia.com/*
// @require      https://unpkg.com/idb@8.0.3/build/umd.js
// @run-at       document-end
// @grant        none
// @updateURL    https://raw.githubusercontent.com/thisaueser/Bio-Update-Tracker/main/main.user.js
// @downloadURL  https://raw.githubusercontent.com/thisaueser/Bio-Update-Tracker/main/main.user.js
// ==/UserScript==

(function () {
    'use strict';

    // 工具函数

    function safeJSONParse(str) {
        try {
            return JSON.parse(str);
        } catch (e) {
            console.error('[BioTracker] JSON parse failed:', e);
            return null;
        }
    }

    function decompressIfNeeded(str) {
        if (
            typeof str === 'string' &&
            str.startsWith(ONLINE_PROFILE_DESCRIPTION_COMPRESSION_MAGIC)
        ) {
            try {
                return LZString.decompressFromUTF16(str.substring(1));
            } catch (e) {
                // console.warn('[BioTracker] decompress failed:', e);
                return null;
            }
        }
        return null;
    }

    // Diff UI

    const DiffPro = (() => {
        let root = null;
        let keyHandler = null;
        let unbindScroll = null;
        let isDark = true;

        function myersDiff(a, b) {
            const A = a.split('\n');
            const B = b.split('\n');

            const N = A.length;
            const M = B.length;
            const MAX = N + M;

            const v = {};
            v[1] = 0;

            const trace = [];

            for (let d = 0; d <= MAX; d++) {
                trace.push({ ...v });

                for (let k = -d; k <= d; k += 2) {
                    let x;

                    if (k === -d || (k !== d && v[k - 1] < v[k + 1])) {
                        x = v[k + 1];
                    } else {
                        x = v[k - 1] + 1;
                    }

                    let y = x - k;

                    while (x < N && y < M && A[x] === B[y]) {
                        x++;
                        y++;
                    }

                    v[k] = x;

                    if (x >= N && y >= M) {
                        return backtrack(trace, A, B);
                    }
                }
            }
        }

        function backtrack(trace, A, B) {
            let x = A.length;
            let y = B.length;
            const out = [];

            for (let d = trace.length - 1; d >= 0; d--) {
                const v = trace[d];
                const k = x - y;

                let prevK;

                if (k === -d || (k !== d && v[k - 1] < v[k + 1])) {
                    prevK = k + 1;
                } else {
                    prevK = k - 1;
                }

                const prevX = v[prevK];
                const prevY = prevX - prevK;

                while (x > prevX && y > prevY) {
                    out.unshift({ type: 'ctx', text: A[x - 1] });
                    x--;
                    y--;
                }

                if (d === 0) break;

                if (x === prevX) {
                    out.unshift({ type: 'add', text: B[y - 1] });
                    y--;
                } else {
                    out.unshift({ type: 'del', text: A[x - 1] });
                    x--;
                }
            }

            return out;
        }

        function charDiff(a, b) {
            const A = a.split('');
            const B = b.split('');

            const dp = Array(A.length + 1)
                .fill(0)
                .map(() => Array(B.length + 1).fill(0));

            for (let i = 1; i <= A.length; i++) {
                for (let j = 1; j <= B.length; j++) {
                    dp[i][j] =
                        A[i - 1] === B[j - 1]
                            ? dp[i - 1][j - 1] + 1
                            : Math.max(dp[i - 1][j], dp[i][j - 1]);
                }
            }

            let i = A.length,
                j = B.length;
            let oldHTML = '',
                newHTML = '';

            while (i > 0 || j > 0) {
                if (i > 0 && j > 0 && A[i - 1] === B[j - 1]) {
                    oldHTML = A[i - 1] + oldHTML;
                    newHTML = B[j - 1] + newHTML;
                    i--;
                    j--;
                } else if (
                    j > 0 &&
                    (i === 0 || dp[i][j - 1] >= dp[i - 1][j])
                ) {
                    newHTML =
                        `<span class="add-inline">${B[j - 1]}</span>` +
                        newHTML;
                    j--;
                } else {
                    oldHTML =
                        `<span class="del-inline">${A[i - 1]}</span>` +
                        oldHTML;
                    i--;
                }
            }

            return { oldHTML, newHTML };
        }

        function createUI() {
            root = document.createElement('div');
            document.body.appendChild(root);

            const shadow = root.attachShadow({ mode: 'open' });

            shadow.innerHTML = `
    <style>
    :host {
    --bg: #0d1117;
    --fg: #c9d1d9;
    --add-bg: #12261e;
    --add-inline: #2ea043;
    --del-bg: #2b1d1d;
    --del-inline: #f85149;
    }

    :host(.light) {
    --bg: #ffffff;
    --fg: #111;
    --add-bg: #e6ffec;
    --add-inline: #acf2bd;
    --del-bg: #ffebe9;
    --del-inline: #ffc1c0;
    }

    .wrapper {
    position: fixed;
    inset: 0;
    background: var(--bg);
    color: var(--fg);
    /* BC R135 将游戏基准字号移至 <html>；弹窗固定使用浏览器默认字号，避免继承游戏大字号。 */
    font-size: medium;
    font-family: monospace;
    display: flex;
    flex-direction: column;
    z-index: 999999;
    }

    .header {
    height: 44px;
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 0 10px;
    border-bottom: 1px solid #30363d;
    }

    .content {
    flex: 1;
    display: flex;
    overflow: hidden;
    }

    .panel {
    width: 50%;
    overflow: auto;
    font-size: 14px;
    line-height: 18px;
    }

    .row {
    display: flex;
    min-height: 18px;
    width: max-content;
    min-width: 100%;
    }

    .ln {
    width: 50px;
    text-align: right;
    padding-right: 8px;
    color: #8b949e;
    flex-shrink: 0;
    }

    .code {
    white-space: pre;
    padding: 0 8px;
    min-width: 0;
    }

    .add { background: var(--add-bg); }
    .del { background: var(--del-bg); }
    .add-inline { background: var(--add-inline); }
    .del-inline { background: var(--del-inline); }

    .empty .code {
    height: 18px;
    }

    .close, .theme {
    cursor: pointer;
    margin-left: 10px;
    }
    </style>

    <div class="wrapper">
    <div class="header">
        <div>Diff Viewer</div>
        <div>
        <span class="theme" id="themeBtn">🌓</span>
        <span class="close" id="closeBtn">✕</span>
        </div>
    </div>

    <div class="content">
        <div class="panel" id="left"></div>
        <div class="panel" id="right"></div>
    </div>
    </div>
    `;

            return shadow;
        }

        function syncScroll(a, b) {
            let lock = false;

            function sync(from, to) {
                if (lock) return;
                lock = true;

                const maxFrom = from.scrollHeight - from.clientHeight;
                const maxTo = to.scrollHeight - to.clientHeight;

                const ratio = maxFrom <= 0 ? 0 : from.scrollTop / maxFrom;

                to.scrollTop = ratio * maxTo;
                to.scrollLeft = from.scrollLeft;

                lock = false;
            }

            function onA() {
                sync(a, b);
            }

            function onB() {
                sync(b, a);
            }

            a.addEventListener('scroll', onA);
            b.addEventListener('scroll', onB);

            return () => {
                a.removeEventListener('scroll', onA);
                b.removeEventListener('scroll', onB);
            };
        }

        function equalizeHeight(left, right) {
            const max = Math.max(left.children.length, right.children.length);

            while (left.children.length < max) {
                left.appendChild(makeRow('', '', 'empty'));
            }

            while (right.children.length < max) {
                right.appendChild(makeRow('', '', 'empty'));
            }
        }

        function makeRow(line, text, type = '') {
            const row = document.createElement('div');
            row.className = 'row ' + type;

            const ln = document.createElement('div');
            ln.className = 'ln';
            ln.textContent = line;

            const code = document.createElement('div');
            code.className = 'code';
            code.innerHTML = text;

            row.appendChild(ln);
            row.appendChild(code);

            return row;
        }

        function destroy() {
            if (keyHandler) {
                window.removeEventListener('keydown', keyHandler, true);
                keyHandler = null;
            }

            if (unbindScroll) {
                unbindScroll();
                unbindScroll = null;
            }

            root?.remove();
            root = null;
        }

        function render(oldStr, newStr) {
            const shadow = createUI();

            const host = root.shadowRoot.host;
            const left = shadow.getElementById('left');
            const right = shadow.getElementById('right');

            shadow.getElementById('closeBtn').onclick = destroy;

            shadow.getElementById('themeBtn').onclick = () => {
                isDark = !isDark;
                host.classList.toggle('light', !isDark);
            };

            const diff = myersDiff(oldStr, newStr);

            let l = 1,
                r = 1;

            for (let i = 0; i < diff.length; i++) {
                let delBlock = [];
                let addBlock = [];

                while (i < diff.length && diff[i].type === 'del') {
                    delBlock.push(diff[i]);
                    i++;
                }
                while (i < diff.length && diff[i].type === 'add') {
                    addBlock.push(diff[i]);
                    i++;
                }

                if (delBlock.length > 0 || addBlock.length > 0) {
                    const max = Math.max(delBlock.length, addBlock.length);
                    for (let j = 0; j < max; j++) {
                        const d = delBlock[j];
                        const a = addBlock[j];

                        if (d && a) {
                            const cd = charDiff(d.text, a.text);
                            left.appendChild(makeRow(l++, cd.oldHTML, 'del'));
                            right.appendChild(makeRow(r++, cd.newHTML, 'add'));
                        } else if (d) {
                            left.appendChild(makeRow(l++, d.text, 'del'));
                            right.appendChild(makeRow('', '', 'empty'));
                        } else if (a) {
                            left.appendChild(makeRow('', '', 'empty'));
                            right.appendChild(makeRow(r++, a.text, 'add'));
                        }
                    }
                    i--;
                    continue;
                }

                const d = diff[i];
                if (d.type === 'ctx') {
                    left.appendChild(makeRow(l++, d.text));
                    right.appendChild(makeRow(r++, d.text));
                }
            }

            equalizeHeight(left, right);

            unbindScroll = syncScroll(left, right);

            keyHandler = (e) => {
                if (
                    e.key === 'Escape' ||
                    (e.altKey && e.key === 'q') ||
                    (e.ctrlKey && e.shiftKey && e.key === 'd')
                ) {
                    destroy();
                }
            };

            window.addEventListener('keydown', keyHandler, true);
        }

        return {
            show(a, b) {
                destroy();
                render(a, b);
            },
        };
    })();

    // Bio逻辑

    // 只抑制“连续收到的相同 Bio”，不做永久去重或时间窗口去重。
    // 因此 A -> B -> A -> B 会被视为四个连续状态变化，不会因为 B 曾经出现过而漏报。
    // 同一份 Bio 经 ChatRoomSyncCharacter 和 ChatRoomSync 连续重复送达时，只比较一次。
    const lastObservedBioMap = new Map();

    function getBioFingerprint(char) {
        const raw = char.Description;
        // 与 compareBio 使用相同的解压规则，避免压缩格式差异造成重复比较。
        return decompressIfNeeded(raw) ?? raw;
    }

    function shouldProcess(memberNumber, fingerprint) {
        const previous = lastObservedBioMap.get(memberNumber);
        if (previous === fingerprint) return false;

        // 只记住最近一次观察到的状态；后续出现不同 Bio 后，旧状态即可再次触发。
        lastObservedBioMap.set(memberNumber, fingerprint);
        return true;
    }

    function extractDescription(data) {
        if (!data?.characterBundle) return null;

        const parsed = safeJSONParse(data.characterBundle);
        if (!parsed || typeof parsed.Description !== 'string') return null;

        const raw = parsed.Description;
        const decompressed = decompressIfNeeded(raw);

        return decompressed ?? raw;
    }

    function notifyBioChange(char, oldDesc, newDesc) {
        if (oldDesc === newDesc) return;

        const name = char.Nickname || char.Name;
        const line = document.createElement('span');
        line.textContent = `bio更新：${name} (${char.MemberNumber})   `;

        const link = document.createElement('a');
        link.textContent = '查看变化';
        link.href = '#';
        link.addEventListener('click', (e) => {
            e.preventDefault();
            DiffPro.show(oldDesc, newDesc);
        });

        line.appendChild(link);
        fbcChatNotify([line]);
    }

    // 第一次观察到该成员时，以 WCE 历史资料作为比较基线。
    async function compareBio(db, char) {
        try {
            const oldData = await db.get('profiles', char.MemberNumber);
            if (!oldData) return;

            const oldDesc = extractDescription(oldData) || '';
            const newRaw = char.Description;
            const newDesc = decompressIfNeeded(newRaw) ?? newRaw;
            notifyBioChange(char, oldDesc, newDesc);
        } catch (e) {
            // IndexedDB 读取失败不应产生未处理的 Promise rejection。
            console.warn('[BioTracker] 读取个人资料失败:', e);
        }
    }

    // SDK 初始化

    function waitForSdk() {
        if (!window.bcModSdk) {
            setTimeout(waitForSdk, 1000);
            return;
        }
        init().catch(e => console.error('[BioTracker] 初始化失败:', e));
    }

    async function init() {
        const mod = window.bcModSdk.registerMod({
            name: 'Bio Update Tracker',
            fullName: 'Bio Update Tracker',
            version: '1.0.6',
            repository: 'https://github.com/thisaueser/Bio-Update-Tracker'
        });

        const db = await idb.openDB('bce-past-profiles');
        // 主页面或账号 iframe 被关闭/移除时释放连接。
        window.addEventListener('pagehide', event => { if (!event.persisted) db.close(); });

        // 每个成员单独串行处理，确保快速连续的 Bio 变化按收到顺序比较。
        const processingMap = new Map();

        function handleCharacter(char) {
            // 部分同步包可能不包含 Description；不能把“字段缺失”误判成 Bio 被清空。
            // 真正清空的 Bio 应由明确的空字符串表示，仍会正常参与比较。
            if (!char || typeof char.MemberNumber !== 'number' ||
                typeof char.Description !== 'string') return;

            const snapshot = {
                MemberNumber: char.MemberNumber,
                Name: char.Name,
                Nickname: char.Nickname,
                Description: char.Description
            };
            const fingerprint = getBioFingerprint(snapshot);
            const previousDescription = lastObservedBioMap.get(snapshot.MemberNumber);

            // 只去掉连续重复的相同状态；A -> B -> A -> B 中每次状态转换都保留。
            if (!shouldProcess(snapshot.MemberNumber, fingerprint)) return;

            const previousTask = processingMap.get(snapshot.MemberNumber) || Promise.resolve();
            const task = previousTask.catch(() => {}).then(async () => {
                if (previousDescription === undefined) {
                    // 本页面第一次见到该成员：与 WCE 保存的历史 Bio 比较。
                    await compareBio(db, snapshot);
                } else {
                    // 后续同步直接与上一次收到的 Bio 比较，避免 WCE 写库时序吞掉中间变化。
                    notifyBioChange(snapshot, previousDescription, fingerprint);
                }
            });

            processingMap.set(snapshot.MemberNumber, task);
            void task.catch(e => console.warn('[BioTracker] 处理 Bio 变化失败:', e)).finally(() => {
                if (processingMap.get(snapshot.MemberNumber) === task) {
                    processingMap.delete(snapshot.MemberNumber);
                }
            });
        }

        function hookCharacterUpdate(functionName, getCharacters) {
            try {
                mod.hookFunction(functionName, 12, (args, next) => {
                    try {
                        const characters = getCharacters(args[0]);
                        for (const char of characters) handleCharacter(char);
                    } catch (e) {
                        console.warn(`[BioTracker] ${functionName} 数据处理失败:`, e);
                    }
                    // 插件只旁听同步数据，始终原样继续游戏 Hook 链。
                    return next(args);
                });
                console.log(`[BioTracker] Hook ${functionName} 已安装`);
            } catch (e) {
                console.warn(`[BioTracker] Hook ${functionName} 失败:`, e);
            }
        }

        // BC 2026-11-29 !7050：单角色同步由 ChatRoomSyncCharacter 处理。
        // ChatRoomSyncSingle 被保留为弃用兼容函数，但函数体为空；不要依赖它接收更新。
        hookCharacterUpdate('ChatRoomSyncCharacter', data =>
            data?.Character ? [data.Character] : []
        );

        // 新进房间时仍会收到整批角色数据。
        hookCharacterUpdate('ChatRoomSync', data =>
            Array.isArray(data?.Character) ? data.Character : []
        );

        // 仅为旧版 BC 保留旧入口；新版该函数为空，不会重复处理。
        hookCharacterUpdate('ChatRoomSyncSingle', data =>
            data?.Character ? [data.Character] : []
        );
    }

    waitForSdk();
})();
