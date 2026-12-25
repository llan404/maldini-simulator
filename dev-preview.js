/* ============================================================================
   新界面总览页的「场景」驱动（仅本地调试用，不会进上线产物）
   ---------------------------------------------------------------------------
   preview.html 用 iframe 打开 index.html?pv=<场景名>，本脚本在页面加载完后：
     自动跳过开场 → 选「中等」开新局 → 打开对应的卡片 / 弹窗。
   场景表见下方 SCENES；新增一种卡片时在这里加一项，preview.html 里再加一格即可。
   ⚠ 不清 localStorage、不存档（用户的存档 / 设置都不动）；index.html 内联脚本见到 ?pv= 时强制新界面。
   ⚠ 本文件由 index.html 的 <!-- dev-tools --> 块加载，build.mjs 会把那段整体删掉，且本文件在 EXCLUDE 里。
   ========================================================================== */
(function () {
    'use strict';
    var m = location.search.match(/[?&]pv=([\w-]+)/);
    if (!m) return;
    var scene = m[1];

    var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
    function visible(el) { return el && el.getClientRects().length > 0 && !el.disabled; }
    async function clickIf(sel) {
        var b = document.querySelector(sel);
        if (visible(b)) { b.click(); await sleep(160); return true; }
        return false;
    }
    // 关掉所有挡路的弹窗（开场 / 周报 / 随机事件：随机事件点第一个选项）
    async function closeAll() {
        for (var i = 0; i < 30; i++) {
            var any = false;
            var sels = ['#close-test-notice', '#close-event', '#season-intro-continue', '#close-random-event', '#close-result'];
            for (var k = 0; k < sels.length; k++) any = (await clickIf(sels[k])) || any;
            var opt = [].slice.call(document.querySelectorAll('#random-event-options button')).filter(visible)[0];
            if (opt) { opt.click(); await sleep(160); any = true; }
            if (!any) break;
        }
    }
    function showEvent(id) {
        randomEventModal.classList.add('hidden');
        currentRandomEvents = [id];
        randomEventIndex = 0;
        showNextRandomEvent();
    }

    function showWarning(key, stat, value) {
        randomEventModal.classList.add('hidden');
        gameStats[stat] = value; updateScoreboard();
        var w = statWarningEvtMap[key];
        displayWarningEvent(w.title, w.description, w.note, key);
    }

    // 赛程 / 积分榜预览：不弹周报，直接按赛程踢 n 轮（与「开始比赛」同一套 drawOpponent + playRound + 记 matchHistory）。
    // opts.season：改成第几赛季（≥2 才有转会窗行）；opts.ucl：给本赛季抽欧冠赛程（赛程表里插欧战行）。
    function simRounds(n, opts) {
        opts = opts || {};
        if (opts.season) gameStats.season = opts.season;
        if (opts.ucl) {
            gameStats.euroType = 'ucl';
            gameStats.hasUCL = true;
            gameStats.uclFixtures = drawUclFixtures();
        }
        ['trust', 'media', 'fans', 'player'].forEach(function (k) { gameStats[k] = Math.max(gameStats[k], 60); });  // 免得中途触发结局
        for (var i = 0; i < n; i++) {
            var opp = drawOpponent();
            var r = playRound(opp);
            gameStats.round = Math.min(38, gameStats.round + 1);
            if (!r) break;
            matchHistory.push({ round: gameStats.round, opponent: opp, result: r.result, score: r.score });
        }
        updateScoreboard();
    }
    function openModal(btnId) { document.getElementById(btnId).click(); }

    // 存档 / 图鉴预览：把指定前缀的 localStorage 键改到内存里读写（seed 为初始内容）。
    // 预览页与游戏同源，直接写 localStorage 会盖掉用户真实存档；这样在预览格里点保存 / 删除也只动内存。
    function sandboxStorage(prefixes, seed) {
        var mem = Object.assign({}, seed || {});
        var P = Storage.prototype, gi = P.getItem, si = P.setItem, ri = P.removeItem;
        function hit(k) { k = String(k); return prefixes.some(function (p) { return k.indexOf(p) === 0; }); }
        P.getItem = function (k) { return hit(k) ? (Object.prototype.hasOwnProperty.call(mem, k) ? mem[k] : null) : gi.call(this, k); };
        P.setItem = function (k, v) { if (hit(k)) mem[k] = String(v); else si.call(this, k, v); };
        P.removeItem = function (k) { if (hit(k)) delete mem[k]; else ri.call(this, k); };
    }
    // 决策记录预览：按游戏里各处 choiceHistory.push 的同一结构塞十来条（只进内存，不存档）
    function seedHistory() {
        var H = [
            { round: 1, roundLabel: '第1–2轮', eventName: '方针调整', optionText: '对外口径：常规 → 低调；资金：常规 → 投入', effects: {},
              note: '<span class="history-note-label">三组方针合计每周：</span>' + policyFmtEffects({ trust: 3, media: -2, budget: -100, player: 2 }, 'history'), kind: 'special' },
            { round: 2, eventName: '舆论风波', optionText: '向媒体解释事情的原委，承诺会尽全力充当球员和教练之间的润滑剂。', effects: { media: 5, trust: -3 }, kind: 'special' },
            { round: 3, roundLabel: '夏季转会窗', eventName: '转会引援', optionText: '签下特奥·埃尔南德斯（成交价 €2200万）', effects: { fans: 4, player: 3 }, kind: 'special' },
            { round: 4, eventName: '回扣风波', optionText: '解释这么点回扣不够自己拿的。', effects: { trust: 5, budget: -400 }, kind: 'special' },
            { round: 5, eventName: '警戒 · 更衣室', optionText: '召开全队会议，把话说开。', effects: { player: 6, budget: -200 }, kind: 'event' },
            { round: 6, eventName: '经纪人来访', optionText: '尝试提前续约，稳定更衣室情绪。', effects: { budget: -600, player: 6, media: 3 }, kind: 'special' },
            { round: 7, roundLabel: '第7–8轮', eventName: '方针调整', optionText: '更衣室：常规 → 从严', effects: {},
              note: '<span class="history-note-label">三组方针合计每周：</span>' + policyFmtEffects({ trust: 3, media: -2, fans: 3, player: -2 }, 'history'), kind: 'special' },
            { round: 8, eventName: '青训天才', optionText: '直接提拔进一线队，让他知道职业足球到底是什么强度。', effects: { player: 7, trust: -5 }, kind: 'special' },
            { round: 9, eventName: '更衣室领袖', optionText: '让队长上替补席，谁闹情绪谁就别上场。', effects: { trust: 5, player: -5, fans: -5 }, kind: 'special' },
            { round: 10, eventName: '球员交易', optionText: '出售凯西（套现 €3500万）', effects: { budget: 3500, fans: -4 }, kind: 'special' }
        ];
        H.forEach(function (e) { choiceHistory.push(e); });
    }

    // 转会窗预览：第三赛季夏窗（欧冠标签可见），预算 €2800万（+球迷宠儿挂牌生效 200 = €3000万），固定 8 人牌池（不随机）；
    // 法国中锋已签下、天才守门员谈过未签（继续谈判）、葡萄牙边锋 €3500万 > 预算（预算不足）。只动内存。
    // 球员工资（新界面）：阵容里已有克罗地亚铁腰（周薪 35）+ 老合同 25；上个窗口挂牌的「球迷宠儿小将」在开窗时生效（提示条），
    // 本窗签下法国中锋（周薪 20）→ 表头「周薪总额 €60万 → €80万」；高薪老将本窗挂牌（已挂牌 · 下个转会窗离队）
    function seedTransfer() {
        gameStats.season = 3; gameStats.uclTagShown = true;
        gameStats.budget = 2800; updateScoreboard();
        gameStats.signedPlayers = ['dm_cro']; gameStats.playerWage = { dm_cro: 35 };
        gameStats.pendingSales = [{ kind: 'squad', id: 'fan_fav', price: 200, s: 2, r: 20 }];
        var ids = ['lb_winger', 'winger_pt', 'striker_fr', 'gk_talent', 'amf_fk', 'cb_den', 'cm_bel'];
        var pool = ids.map(function (id) { return transferBuyPlayers.find(function (p) { return p.id === id; }); });
        pool.push(Object.assign({}, transferBuyPlayers.find(function (p) { return p.id === 'maestro'; }), { tag: '回归', tagColor: 'return', cost: 1800, signIntent: 40 }));
        openTransferMarket(3, { pool: pool });
        tmState.purchased.add('striker_fr');
        gameStats.signedPlayers.push('striker_fr'); gameStats.playerWage.striker_fr = 20;
        tmState.nego.striker_fr = { intent: 70, extraOffer: 0, lastDelta: null, champUsed: false, starterUsed: false, intelUsed: false };
        tmState.nego.gk_talent = { intent: 48, extraOffer: 0, lastDelta: null, champUsed: false, starterUsed: false, intelUsed: false };
        if (usesNewRules()) wageListSale('squad', 'veteran', 350, '高薪老将');
        else tmState.sold.add('veteran');
        renderWageReadout();
    }

    // 手机·球员档案 / 列表预览（新界面）：第三赛季第 10 轮，阵容 6 人；葡萄牙边锋成交价 €3500万、成长值 6、周薪 21。
    // 任何球员都能挂牌：价 = 成交价 × 0.8（葡萄牙边锋 €2800万）；飞翼左后卫有球探求购（scoutSellable）→ ×1.1 = €2500万。
    // sale：'open' 可挂牌 / 'listed' 已挂牌 / 'closed' 第五赛季冬窗后无法挂牌；opts.list = 停在列表页，opts.confirm = 弹出挂牌确认框
    function seedDossier(sale, opts) {
        opts = opts || {};
        gameStats.season = sale === 'closed' ? 5 : 3; gameStats.round = sale === 'closed' ? 24 : 10;
        if (sale === 'closed') gameStats.winterWindowDone = true;
        gameStats.signedPlayers = ['winger_pt', 'lb_winger', 'striker_fr', 'dm_cro', 'cm_youth_it', 'cb_den'];
        gameStats.purchasePrice = { winger_pt: 3500, lb_winger: 2200 };
        gameStats.playerWage = { winger_pt: 21 };
        gameStats.playerGrowth = { winger_pt: 6, lb_winger: 3 };
        gameStats.scoutSellable = ['lb_winger'];
        if (sale === 'listed') wageListSale('player', 'winger_pt', playerSalePrice('winger_pt'), transferBuyPlayers.find(function (p) { return p.id === 'winger_pt'; }).name);
        openTeamNews('players');
        if (opts.list) return;
        if (opts.confirm) { playerSaleConfirm('winger_pt', function () { openPlayerDetail('winger_pt'); }); return; }
        openPlayerDetail('winger_pt');
    }

    // 球员伤病预览（新界面 injury-system.js）：第四赛季第 14 轮，阵容 5 人；
    // 玻璃进攻手重伤（膝盖韧带撕裂，还要 8 周 / 共 9 周）、上帝的指挥中伤（大腿肌肉拉伤，还要 2 / 3 周）；手机「球员」图标亮红点
    function seedInjury() {
        gameStats.season = 4; gameStats.round = 14;
        gameStats.signedPlayers = ['striker_glass', 'maestro', 'winger_pt', 'lb_winger', 'mid_steady'];
        gameStats.purchasePrice = { striker_glass: 2000, maestro: 5500, winger_pt: 3500, lb_winger: 2200, mid_steady: 2000 };
        gameStats.playerGrowth = { striker_glass: 3, maestro: 7, winger_pt: 6, lb_winger: 5, mid_steady: 4 };
        var st = ensureInjuryState();
        st.week = 70;
        st.injuries = {
            striker_glass: { level: 2, part: '膝盖韧带撕裂', weeksLeft: 8, weeksTotal: 9, s: 4, r: 12, penalty: 7 },
            maestro:       { level: 1, part: '大腿肌肉拉伤', weeksLeft: 2, weeksTotal: 3, s: 4, r: 12, penalty: 8 }
        };
        st.log = [{ id: 'striker_glass', level: 2, s: 4, r: 12, weeks: 9 }, { id: 'maestro', level: 1, s: 4, r: 12, weeks: 3 }];
        st.severeSeasons = { striker_glass: [4] };
        st.unseen = true;
        updateBudget(2000);
        updateScoreboard(); updateInjuryDot();
    }

    // 续约谈判预览：第四赛季、预算 €3000万（只动内存；结算页的「确认」才会真的结算数值）
    function seedNego() {
        gameStats.season = 4; gameStats.round = 2;
        gameStats.budget = 3000; updateScoreboard();
    }

    var SCENES = {
        // —— 主界面 ——
        main: async function () {          // 打完第一周：报纸有赛果、方针面板有结算
            updateBudget(8000);
            await clickIf('#start-match');
            await sleep(600);
            await closeAll();
        },
        'main-wage': async function () {   // 球员工资：第三赛季第 6 周，阵容 4 人（12+21+60+22）+ 老合同 25 → 报纸预算旁「周薪 €140万」
            gameStats.season = 3; gameStats.round = 10;
            gameStats.signedPlayers = ['lb_winger', 'winger_pt', 'maestro', 'cb_den'];
            gameStats.playerWage = { lb_winger: 12, winger_pt: 21, maestro: 60 };   // 克亚尔没记录 → 按身价推算 22
            gameStats.wageExtra = 0;
            updateBudget(3200);
            updateScoreboard();
        },
        'main-arrears': function () {      // 欠薪：预算付不起本周工资 → 付到 0、连续欠薪第 2 周（球员 −3 信任 −2 媒体 −2）+ 预算旁红框「欠薪 2 周」
            gameStats.season = 4; gameStats.round = 14;
            gameStats.signedPlayers = ['winger_pt', 'maestro', 'striker_ger'];
            gameStats.wageExtra = 40; gameStats.wageArrears = 1;
            gameStats.budget = 60;
            updateScoreboard();
            wagePayWeekly();
        },
        'main-magic': function () {        // 魔力电话已解锁：「开始比赛」右侧紫色纸签可点（未解锁时不显示，见 main）；同时带周薪读数
            gameStats.season = 2; gameStats.round = 6;
            gameStats.signedPlayers = ['lb_winger', 'maestro'];
            gameStats.playerWage = { lb_winger: 12, maestro: 60 };
            gameStats.magicPhoneUnlocked = true; updateMagicPhoneBtn();
            updateBudget(1500);
            updateScoreboard();
        },
        'main-injury': function () {       // 球员伤病：两人伤停 → 手机「球员」图标亮红点（点开球员档案后熄灭）
            seedInjury();
        },
        'injury-card': function () {       // 伤病卡「队医的报告」：上帝的指挥中伤 → 四个选项（含仅中伤可选的打封闭）
            seedInjury();
            ensureInjuryState().cardPending = { id: 'maestro' };
            randomEventModal.classList.add('hidden');
            currentRandomEvents = injuryPrependCard([]);
            randomEventIndex = 0;
            showNextRandomEvent();
        },
        agenda: function () {              // 警戒议程卡
            var ps = ensurePolicyState(); var c = AGENDA_CARDS[0];
            ps.agendaPending = { id: c.id, stat: c.stat, value: 24 };
            renderPolicyPanel(); refreshStartBtn();
        },
        // —— 赛程 / 意甲积分榜 ——
        schedule:        function () { openModal('show-schedule-btn'); },                                   // 赛季初：全部待赛，R1 为本轮
        'schedule-mid':  function () { simRounds(13, { season: 2, ucl: true }); openModal('show-schedule-btn'); },   // 第二赛季踢完 13 轮：已赛 / 本轮 / 欧冠行 / 转会窗行
        standings:       function () { openModal('show-standings-btn'); },                                  // 赛季初：全 0 分
        'standings-mid': function () { simRounds(15); openModal('show-standings-btn'); },                    // 踢完 15 轮：积分拉开

        // —— 周报（#match-result-modal.weekly，event-flow.js 的 showWeeklyReport；赛果固定，不随机）——
        weekly: function () {                                                                              // 普通一周：第 3–4 轮，一胜一负
            simRounds(4);
            showWeeklyReport({ result: 'win', score: '2:1', opponent: { name: '拉齐奥' } },
                             { result: 'loss', score: '0:3', opponent: { name: '亚特兰大' } });
        },
        'weekly-effects': function () {                                                                    // 第 11–12 轮，一平一胜；信任 / 媒体 / 球迷低于 30 → 多一行「当前效果」
            simRounds(12);
            gameStats.trust = 12; gameStats.media = 24; gameStats.fans = 22; updateScoreboard();
            showWeeklyReport({ result: 'draw', score: '1:1', opponent: { name: '国际米兰' } },
                             { result: 'win', score: '3:0', opponent: { name: '萨索洛' } });
        },
        'weekly-wage': function () {                                                                       // 球员工资：第三赛季第 9–10 周，周报多一行「本周工资 −€140万」（关周报时按同一个数扣）
            simRounds(10, { season: 3 });
            gameStats.signedPlayers = ['lb_winger', 'winger_pt', 'maestro', 'cb_den'];
            gameStats.playerWage = { lb_winger: 12, winger_pt: 21, maestro: 60 };
            gameStats.budget = 3000; updateScoreboard();
            showWeeklyReport({ result: 'win', score: '2:0', opponent: { name: '罗马' } },
                             { result: 'draw', score: '1:1', opponent: { name: '那不勒斯' } });
        },
        'weekly-arrears': function () {                                                                    // 欠薪：预算 €60万 付不起本周工资 → 红字「本周工资 −€…万（欠薪 2 周）」
            simRounds(14, { season: 4 });
            gameStats.signedPlayers = ['winger_pt', 'maestro', 'striker_ger'];
            gameStats.wageExtra = 40; gameStats.wageArrears = 1;
            gameStats.budget = 60; updateScoreboard();
            showWeeklyReport({ result: 'loss', score: '0:2', opponent: { name: '尤文图斯' } },
                             { result: 'win', score: '1:0', opponent: { name: '都灵' } });
        },

        // —— 赛季任务（底栏第四格）——
        'season-tasks':  function () { openModal('show-tasks-btn'); },                                      // 第一赛季：两条任务
        'season-tasks-late': function () {                                                                 // 第三赛季：两条任务（含【欧冠】红字）+ 可选任务「支持点」进行中（1/3，带选项）
            gameStats.season = 3; gameStats.supportTaskActive = true; gameStats.zlatanSupport = 1;
            openModal('show-tasks-btn');
        },
        'season-tasks-done': function () {                                                                 // 第二赛季：一条任务 + 可选任务已完成（3/3 转灰）
            gameStats.season = 2; gameStats.supportTaskActive = true; gameStats.zlatanSupport = 3;
            openModal('show-tasks-btn');
        },

        // —— 转会窗（#transfer-market-modal，src/transfer-system.js）——
        transfer: function () {                                                                            // 第三赛季夏窗：8 人两页；已签下 / 继续谈判 / 预算不足 / 意向签约 + 欧冠·回归·高风险标签；出售一行已出售
            seedTransfer();
            renderTransferMarket();
        },
        'transfer-sign': function () {                                                                     // 签约谈判：飞翼左后卫，已提高过一次报价（意向 60 → 75 达标），话术谈判置灰
            seedTransfer();
            tmStartNego(transferBuyPlayers.find(function (p) { return p.id === 'lb_winger'; }));
            signNegoOption('raise');
        },
        'transfer-sign-wage': function () {                                                                // 签约谈判 · 提高薪资：葡萄牙边锋提高过一次薪资（周薪 28 → 36，意向 60 → 72）
            seedTransfer();
            gameStats.budget = 4000; renderTransferMarket();
            tmStartNego(transferBuyPlayers.find(function (p) { return p.id === 'winger_pt'; }));
            signNegoOption('raiseWage');
        },
        'transfer-sign-wage-max': function () {                                                            // 提高薪资已用满 3 次 → 置灰「已到上限（3/3 次）」
            seedTransfer();
            gameStats.budget = 4000; renderTransferMarket();
            tmStartNego(transferBuyPlayers.find(function (p) { return p.id === 'winger_pt'; }));
            signNegoOption('raiseWage'); signNegoOption('raiseWage'); signNegoOption('raiseWage');
        },

        // —— 手机·球员档案（#team-news-modal 球员页 → 详情，src/terminal-system.js 的 playerDossierHtml）——
        'player-dossier':        function () { seedDossier('open'); },     // 可挂牌：红色「挂牌出售」+ 下个转会窗生效 / 届时到账
        'player-dossier-listed': function () { seedDossier('listed'); },   // 已挂牌 · 下个转会窗离队
        'player-dossier-closed': function () { seedDossier('closed'); },   // 第五赛季冬窗后：无法挂牌
        'player-list':           function () { seedDossier('listed', { list: true }); },      // 瘦身列表：名字 / 周薪 / 状况 / 挂牌（葡萄牙边锋已挂牌）
        'player-confirm':        function () { seedDossier('open', { confirm: true }); },     // 挂牌确认框：届时到账 €2800万（成交价 × 0.8）+ 下个转会窗生效
        'player-list-injury':    function () { seedInjury(); openTeamNews('players'); },                  // 伤病：球员列表里两人伤停
        'player-list-medical':   function () { seedInjury(); ensureInjuryState().medical = { s: 3, r: 20 }; renderWageReadout(); openTeamNews('players'); },   // 已请理疗团队：名单末尾「医疗团队 · 周薪 €10万」+ 细线框「解雇」
        'player-dossier-injury': function () { seedInjury(); openTeamNews('players'); openPlayerDetail('striker_glass'); },   // 伤病：玻璃进攻手重伤 + 玻璃体质

        // —— 续约谈判（#negotiation-modal，src/transfer-system.js）——
        nego: function () {                                                                                // 第四赛季 · 恰尔汗奥卢第 1 回合（4 个选项，剩余预算读数）
            seedNego();
            openNegotiation('calhanoglu');
        },
        'nego-nofund': function () {                                                                       // 续约超预算置灰：预算只剩 €250万 → 签字费 300 的选项灰掉、注「预算不足」
            seedNego();
            gameStats.budget = 250; updateScoreboard();
            openNegotiation('calhanoglu');
        },
        'nego-donna': function () {                                                                        // 多纳鲁马第 2 回合：上一轮意向变化 + 待结算
            seedNego();
            openDonnaNego();
            var first = donnaNego.nodes[donnaNego.root].options.filter(function (o) { return o.next; })[0];
            donnaChoose(first);
        },
        'nego-result': function () {                                                                       // 结算页：恰尔汗奥卢四回合都选第一项（意向 72 → 续约成功）
            seedNego();
            openNegotiation('calhanoglu');
            for (var i = 0; i < 4; i++) negChoose(negotiationScripts.calhanoglu.rounds[negState.round].options[0]);
        },

        // —— 决策记录 / 游戏存档 / 结局图鉴 ——
        history:         function () { seedHistory(); openModal('show-history-btn'); },                     // 十来条：方针调整（note）/ 随机事件 / 转会 / 警戒议程
        'history-empty': function () { openModal('show-history-btn'); },                                   // 新开局：暂无决策记录
        archive: function () {                                                                             // 两个有档 + 一个空槽（读写都进内存沙盒）
            sandboxStorage(['acm_save_v2_slot']);
            simRounds(9);
            var a = buildSaveData(); a.name = '冠军之路'; localStorage.setItem(SAVE_PREFIX + 1, JSON.stringify(a));
            gameStats.season = 3; gameStats.round = 27;
            var b = buildSaveData(); b.timestamp = '12/19 23:41'; localStorage.setItem(SAVE_PREFIX + 3, JSON.stringify(b));
            gameStats.season = 1; gameStats.round = 9;
            openModal('show-archive-btn');
        },
        'archive-empty': function () { sandboxStorage(['acm_save_v2_slot']); openModal('show-archive-btn'); },
        'archive-confirm': function () {                                                                   // 覆盖已有存档前的通用确认框
            SCENES.archive();
            showConfirm('是否确认覆盖当前存档？', function () {});
        },
        gallery: function () {                                                                             // 新界面全部开放；已达成 6 个（打星）
            sandboxStorage(['acm_endings_v1', 'acm_ending_tomorrow_v1'], { acm_endings_v1: JSON.stringify(['trust', 'seasonFans', 'seasonGood', 'hardClash', 'surprise', 'sheCame']) });
            openModal('show-gallery-btn');
        },
        'gallery-tomorrow': function () {                                                                  // 点开未达成的隐藏结局「明天」：无快照，冠军数按 4 / 2 示意
            SCENES.gallery();
            var c = [].slice.call(document.querySelectorAll('#gallery-grid .gallery-card')).filter(function (el) { return /No\.18/.test(el.textContent); })[0];
            if (c) c.click();
        },

        // —— 预警卡 ——
        'warn-crisis':   function () { showWarning('trustCrisis', 'trust', 24); },
        'warn-critical': function () { showWarning('fansCritical', 'fans', 11); },
        'warn-high':     function () { showWarning('mediaHigh', 'media', 84); },
        'warn-derby':    function () { showEvent('17'); },
        // —— 随机事件卡 ——
        plain:       function () { showEvent('1'); },
        mainline:    function () { showEvent('unknownOneI'); },
        'mainline-1': function () { showEvent('transferRightsA'); },
        news:        function () { showEvent('news01'); },
        compilation: function () { showEvent('newsCompilation'); },
        repeatable:  function () { showEvent('support'); },
        ucl: function () {
            gameStats.euroType = 'ucl';
            renderUclCard('小组赛抽签', 'AC Milan 和 <span class="ucl-hl">皇家马德里</span>、多特蒙德、波尔图 分为一组。',
                [{ text: '确认', onClick: function () {} }]);
        },
        uel: function () {
            gameStats.euroType = 'uel';
            renderUclCard('小组赛抽签', 'AC Milan 和 <span class="ucl-hl">罗马</span>、阿贾克斯、凯尔特人 分为一组。',
                [{ text: '确认', onClick: function () {} }]);
        },
        'ucl-ko': function () {
            gameStats.euroType = 'ucl';
            renderUclCard('欧冠决策', '欧冠八强在即，你们将迎战 <b>拜仁慕尼黑</b>，你决定：', [
                { text: '全力争胜。（球员状态-10）', onClick: function () {} },
                { text: '保力联赛。', onClick: function () {} }
            ]);
        },
        'ucl-win': function () {
            gameStats.euroType = 'ucl';
            renderUclCard('晋级八强！', '你们以 <b>2:1</b> 击败巴黎圣日耳曼，<span class="ucl-hl">晋级八强！</span><br>球队获得奖金€900万！',
                [{ text: '确认', onClick: function () {} }]);
        },
        'ucl-final': function () {
            gameStats.euroType = 'ucl';
            gameStats.hasUCL = true;
            gameStats.uclFinalCount = 1;
            gameStats.uclFixtures = gameStats.uclFixtures || { group: [] };
            gameStats.uclFixtures.final = { name: '皇家马德里', category: 'high' };
            showUclFinalCard();
        },
        'ucl-out': function () {
            gameStats.euroType = 'ucl';
            renderUclCard('止步十六强', '对战多特蒙德的比赛结束，很遗憾，你们以 <b>1:2</b> 憾负多特蒙德。',
                [{ text: '确认', onClick: function () {} }]);
        },
        'uel-final': function () {    // 欧联决赛：对手塞维利亚，第一赛季场地马德里 → 对方有主场优势（旁白走主场版）
            gameStats.euroType = 'uel';
            gameStats.hasUCL = true;
            gameStats.uclFinalCount = 2;
            gameStats.uclFixtures = gameStats.uclFixtures || { group: [] };
            gameStats.uclFixtures.final = { name: '塞维利亚', tier: 'S' };
            showUclFinalCard();
        }
    };

    async function run() {
        // 预览里不要微调器按钮和红色手机框
        var css = document.createElement('style');
        css.textContent = '#uit-fab,#uit-panel,#dev-phone-frame{display:none!important}';
        document.head.appendChild(css);

        await sleep(200);
        await clickIf('#close-test-notice');
        await clickIf('#close-event');
        await clickIf('.select-difficulty[data-difficulty="medium"]');
        await sleep(300);
        await closeAll();
        var fn = SCENES[scene];
        if (!fn) return;
        try { await fn(); } catch (e) { console.error('[dev-preview] 场景出错：' + scene, e); }
        try { parent.postMessage({ pvReady: m[1] }, '*'); } catch (e) {}
    }

    if (document.readyState === 'complete') run();
    else window.addEventListener('load', run);
})();
