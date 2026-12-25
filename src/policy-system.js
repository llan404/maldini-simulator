// ===== 新界面·方针 + 警戒议程卡 =====
// 只在新界面生效（body 没有 .ui-old）。旧界面仍是「八个决策事件 + 决策点」，本文件对它不做任何事。
// 数值与文案在 policyContent.js（POLICY_RULES / POLICY_TEXT / AGENDA_CARDS），sim/sim_policy.js 读同一份做验证。
//
// 一周（= 点一次「开始比赛」踢 2 轮）的流程，以及本文件挂在哪里：
//   开始比赛  → policyOnWeekStart()      生效本周方针、处理锁定（event-flow 的 start 监听）
//   每场比赛  → policyMatchEffects()     赛果→球迷、连胜/连败→媒体（game-core 的 playRound）
//   周报弹出  → policyPrepareWeekly()    算出本周结算存进 pendingSettle（event-flow 的 showWeeklyReport；
//                                        2026-12-25 起周报上不再显示这一块，policyWeeklyReportHtml 留作备用）
//   关周报    → policyApplyWeekly()      结算真正入账，先于预警衰减（event-flow 的 closeResultBtn）
//   赛后流程走完 → policyAfterWeek()     有数值低于警戒线 → 出一张议程卡，选完才能开下一周（event-flow 的 resetAfterMatch）
//
// 状态全部在 gameStats.policyState（随存档走；新游戏为 null，用到时由 ensurePolicyState 补齐）：
//   policy   {voice,locker,funds}  面板上选中的档位（0 左 / 1 常规 / 2 右），下周开赛时生效
//   applied  {…}                    正在生效的档位
//   lock     {…}                    该组还要锁几周（改过的那组开赛后锁 POLICY_RULES.lockWeeks 周）
//   weekNo                          本局累计周数（议程卡冷却用，跨赛季累加）
//   winStreak / lossStreak          连胜 / 连败场数（平局清零）
//   agendaLast {stat: weekNo}       各项上次出卡的周；agendaLastAny 任意一张卡的周
//   agendaRot  {stat: n}            同一项的两张卡轮流出
//   agendaPending {id, stat, value} 待处理的议程卡（有它时「开始比赛」不可点）
//   pendingSettle {…}               周报弹出时已算好、关周报时入账的结算

const POLICY_STATS = ['trust', 'media', 'fans', 'player'];
const POLICY_LABEL_SHORT = { trust: '信任', media: '媒体', fans: '球迷', player: '球员', budget: '预算' };
const POLICY_LABEL_FULL  = { trust: '董事会信任度', media: '媒体声望', fans: '球迷满意度', player: '球员状态', budget: '预算' };

function usesNewRules() {
    return !document.body.classList.contains('ui-old');
}

function ensurePolicyState() {
    if (!usesNewRules()) return null;
    let ps = gameStats.policyState;
    if (!ps || typeof ps !== 'object') ps = gameStats.policyState = {};
    ['policy', 'applied', 'lock', 'agendaLast', 'agendaRot'].forEach(f => {
        if (!ps[f] || typeof ps[f] !== 'object') ps[f] = {};
    });
    POLICY_RULES.groups.forEach(g => {
        const k = g.key;
        if (!Number.isInteger(ps.policy[k]) || !g.options[ps.policy[k]]) ps.policy[k] = 1;
        if (!Number.isInteger(ps.applied[k]) || !g.options[ps.applied[k]]) ps.applied[k] = ps.policy[k];
        if (!Number.isInteger(ps.lock[k]) || ps.lock[k] < 0) ps.lock[k] = 0;
    });
    if (!Number.isFinite(ps.weekNo)) ps.weekNo = 0;
    if (!Number.isFinite(ps.winStreak)) ps.winStreak = 0;
    if (!Number.isFinite(ps.lossStreak)) ps.lossStreak = 0;
    if (!Number.isFinite(ps.agendaLastAny)) ps.agendaLastAny = -99;
    if (ps.agendaPending === undefined) ps.agendaPending = null;
    if (ps.pendingSettle === undefined) ps.pendingSettle = null;
    return ps;
}

// ---------- 数值工具 ----------

// 软上限：数值高于 above 时，涨幅按 factor 折算（向下取整）；跨线的那一截只折算线上的部分
function policySoftCap(cur, delta) {
    const C = POLICY_RULES.softCap;
    if (!C || delta <= 0) return delta;
    const below = Math.max(0, Math.min(delta, C.above - cur));
    return below + Math.floor((delta - below) * C.factor);
}

function policyAddEffects(into, eff) {
    for (const [k, v] of Object.entries(eff || {})) into[k] = (into[k] || 0) + v;
    return into;
}

// 效果 → HTML。style: 'short'（面板：信任+3）/ 'full'（周报：董事会信任度 +3）/ 'history'（决策记录的配色类）
function policyFmtEffects(eff, style) {
    const order = ['trust', 'media', 'fans', 'player', 'budget'];
    const parts = order.filter(k => eff[k]).map(k => {
        const v = eff[k];
        const num = (v > 0 ? '+' : '−') + (k === 'budget' ? `€${Math.abs(v)}万` : Math.abs(v));   // 预算：+€100万 / −€100万
        const cls = style === 'history' ? (v > 0 ? 'history-eff-pos' : 'history-eff-neg') : (v > 0 ? 'pe-pos' : 'pe-neg');
        const label = style === 'full' ? POLICY_LABEL_FULL[k] + ' ' : POLICY_LABEL_SHORT[k];
        return `<span class="${cls}">${label}${num}</span>`;
    });
    return parts.join(style === 'full' ? '，' : ' ');
}

// 本局是否扣例行消耗（困难不扣，见 POLICY_RULES.noDrainDifficulties）
function policyHasDrain() {
    return !(POLICY_RULES.noDrainDifficulties || []).includes(gameStats.difficulty);
}

// 一周的结算（不入账）：例行消耗（已低于 drainFloor 的不扣；困难不扣）+ 方针 + 排名
// policy 不传 = 用正在生效的 applied；面板上的「预计」传选中的 policy
function policyWeeklyEffects(policy) {
    const ps = ensurePolicyState();
    if (!ps) return {};
    const R = POLICY_RULES;
    const use = policy || ps.applied;
    const d = {};
    if (policyHasDrain()) {
        for (const [k, v] of Object.entries(R.weeklyDrain)) {
            if (!(R.drainFloor && gameStats[k] < R.drainFloor)) d[k] = (d[k] || 0) + v;
        }
    }
    R.groups.forEach(g => {
        const eff = g.options[use[g.key]].effects;
        // 预算付不起的方针（投入）本周不执行：方针本身不会把预算扣成负数
        if ((eff.budget || 0) < 0 && gameStats.budget + eff.budget < 0) return;
        policyAddEffects(d, eff);
    });
    const rank = gameStats.ranking;
    if (gameStats.round > 0) {   // 赛季还没开踢时排名无意义，不算
        if (rank <= R.rank.top) policyAddEffects(d, R.rank.topEffects);
        else if (rank >= R.rank.bottomFrom) policyAddEffects(d, R.rank.bottomEffects);
    }
    for (const k of Object.keys(d)) if (!d[k]) delete d[k];
    return d;
}

// 入账前的显示值：软上限、信任低于 15 时预算收入减半（与 updateStat / updateBudget 一致）
function policyDisplayEffects(d) {
    const out = {};
    for (const [k, v] of Object.entries(d)) {
        let x = v;
        if (k === 'budget') { if (x > 0 && gameStats.trust > 0 && gameStats.trust < 15) x = Math.floor(x / 2); }
        else if (x > 0) x = policySoftCap(gameStats[k], x);
        if (x) out[k] = x;
    }
    return out;
}

// ---------- 每场比赛 ----------

function policyMatchEffects(result) {
    const ps = ensurePolicyState();
    if (!ps || gameStats.gameEnded) return;
    const M = POLICY_RULES.match, S = POLICY_RULES.streak;
    const eff = gameStats.media > M.mediaHighAbove ? M.mediaHigh[result] : M[result];
    for (const [k, v] of Object.entries(eff || {})) { updateStat(k, v); if (gameStats.gameEnded) return; }
    if (result === 'win') {
        ps.winStreak += 1; ps.lossStreak = 0;
        if (ps.winStreak % S.len === 0) for (const [k, v] of Object.entries(S.win)) updateStat(k, v);
    } else if (result === 'loss') {
        ps.lossStreak += 1; ps.winStreak = 0;
        if (ps.lossStreak % S.len === 0) for (const [k, v] of Object.entries(S.loss)) updateStat(k, v);
    } else {
        ps.winStreak = 0; ps.lossStreak = 0;
    }
}

// ---------- 每周 ----------

// 开始比赛：选中的方针生效；改过的那组开始锁定。改动写进「决策记录」
function policyOnWeekStart() {
    const ps = ensurePolicyState();
    if (!ps) return;
    ps.weekNo += 1;
    const changes = [];
    POLICY_RULES.groups.forEach(g => {
        const k = g.key;
        if (ps.lock[k] > 0) { ps.lock[k] -= 1; ps.policy[k] = ps.applied[k]; return; }
        if (ps.policy[k] !== ps.applied[k]) {
            changes.push(`${g.name}：${g.options[ps.applied[k]].label} → ${g.options[ps.policy[k]].label}`);
            ps.applied[k] = ps.policy[k];
            ps.lock[k] = POLICY_RULES.lockWeeks;
        }
    });
    if (changes.length) {
        const r = gameStats.round;
        choiceHistory.push({
            round: r + 1,
            roundLabel: `第${r + 1}–${Math.min(38, r + 2)}轮`,
            eventName: '方针调整',
            optionText: changes.join('；'),
            effects: {},
            kind: 'special'   // 2026-12-25 用户：不再附「三组方针合计每周：…」
        });
    }
    renderPolicyPanel();
}

// 周报弹出：算好本周结算存起来，关周报时由 policyApplyWeekly 入账（周报上不显示，2026-12-25 用户要求）
function policyPrepareWeekly() {
    const ps = ensurePolicyState();
    if (!ps) return null;
    ps.pendingSettle = policyWeeklyEffects();
    return ps.pendingSettle;
}

// 本周结算那一行的 HTML（2026-12-25 起周报不再插入，留作备用；须在 policyPrepareWeekly 之后、入账之前调用）
function policyWeeklyReportHtml() {
    const ps = ensurePolicyState();
    if (!ps || !ps.pendingSettle) return '';
    const d = ps.pendingSettle;
    const shown = policyDisplayEffects(d);
    const labels = POLICY_RULES.groups.map(g => g.options[ps.applied[g.key]].label);
    const policyText = labels.every(l => l === '常规') ? '方针全部常规' : `方针 ${labels.join(' / ')}`;
    const rank = gameStats.ranking;
    const rankText = rank <= POLICY_RULES.rank.top ? `排名第 ${rank}（信任 +）`
        : rank >= POLICY_RULES.rank.bottomFrom ? `排名第 ${rank}（信任 −）` : `排名第 ${rank}`;
    const body = policyFmtEffects(shown, 'full') || '无变化';
    return `<div class="news-effects news-policy"><span class="news-effects-label">本周结算</span>：${body}`
        + `<div class="news-policy-src">${policyHasDrain() ? '例行消耗 · ' : ''}${policyText} · ${rankText}</div></div>`;
}

// 关周报：入账（先于预警衰减）
function policyApplyWeekly() {
    const ps = ensurePolicyState();
    if (!ps || !ps.pendingSettle) return;
    const d = ps.pendingSettle;
    ps.pendingSettle = null;
    for (const k of ['budget', 'trust', 'media', 'fans', 'player']) {
        if (!d[k]) continue;
        updateStat(k, d[k]);
        if (gameStats.gameEnded) return;
    }
    wagePayWeekly();   // 球员工资：方针结算之后、预警衰减之前（同在关周报时）
}

// 赛后流程全部走完：有数值低于警戒线 → 下周开赛前出一张议程卡
function policyAfterWeek() {
    const ps = ensurePolicyState();
    if (!ps) return;
    if (!ps.agendaPending && !gameStats.gameEnded && gameStats.round > 0 && gameStats.round < 38) {
        const A = POLICY_RULES.agenda;
        if (ps.weekNo - ps.agendaLastAny >= A.globalCooldownWeeks) {
            const low = POLICY_STATS
                .filter(k => gameStats[k] < A.threshold && ps.weekNo - (ps.agendaLast[k] ?? -99) >= A.statCooldownWeeks)
                .sort((a, b) => gameStats[a] - gameStats[b]);
            if (low.length) {
                const stat = low[0];
                const pool = AGENDA_CARDS.filter(c => c.stat === stat);
                const idx = (ps.agendaRot[stat] || 0) % pool.length;
                ps.agendaRot[stat] = idx + 1;
                ps.agendaLast[stat] = ps.weekNo;
                ps.agendaLastAny = ps.weekNo;
                ps.agendaPending = { id: pool[idx].id, stat, value: gameStats[stat] };
            }
        }
    }
    renderPolicyPanel();
    refreshStartBtn();
}

function policyOptionAffordable(opt) {
    const b = opt.effects.budget || 0;
    return !(b < 0 && gameStats.budget + b < 0);
}

function policyChooseAgenda(optIndex) {
    const ps = ensurePolicyState();
    if (!ps || !ps.agendaPending || gameStats.gameEnded) return;
    const card = AGENDA_CARDS.find(c => c.id === ps.agendaPending.id);
    if (!card) { ps.agendaPending = null; renderPolicyPanel(); refreshStartBtn(); return; }
    const opt = card.options[optIndex];
    if (!opt || !policyOptionAffordable(opt)) return;
    ps.agendaPending = null;
    choiceHistory.push({
        round: gameStats.round,
        eventName: `警戒 ${card.title}`,
        optionText: opt.text,
        effects: opt.effects,
        kind: 'event'
    });
    for (const [k, v] of Object.entries(opt.effects)) {
        updateStat(k, v);
        if (gameStats.gameEnded) break;
    }
    renderPolicyPanel();
    refreshStartBtn();
}

// 新游戏：initializeGame 已把 policyState 置 null，这里只补齐默认值并刷新面板
function resetPolicyForNewGame() {
    if (!usesNewRules()) return;
    ensurePolicyState();
    injuryOnLoad();   // 伤病：补齐 injuryState、刷新手机「球员」红点
    renderPolicyPanel();
}

// 读档：结算只在周报开着时存在，读档时一定已经过时
function policyOnLoad() {
    const ps = ensurePolicyState();
    if (!ps) return;
    ps.pendingSettle = null;
    if (!Array.isArray(gameStats.pendingSales)) gameStats.pendingSales = [];   // 旧存档没有这些字段：补齐（工资照常按 signedPlayers 推算）
    if (!Array.isArray(gameStats.squadSold)) gameStats.squadSold = [];
    if (!gameStats.playerWage || typeof gameStats.playerWage !== 'object') gameStats.playerWage = {};
    if (!Number.isFinite(gameStats.wageExtra)) gameStats.wageExtra = 0;
    if (!Number.isFinite(gameStats.wageArrears)) gameStats.wageArrears = 0;
    if (!Number.isFinite(gameStats.wageShortKey)) gameStats.wageShortKey = 0;
    injuryOnLoad();   // 伤病：旧存档没有 injuryState → 补齐；刷新手机「球员」红点
    renderPolicyPanel();
}

// ---------- 球员工资（新界面；数值在 policyContent.js 的 WAGE_RULES）----------
// 周薪总额 = 已签球员周薪（签约时记下的谈判后周薪；没记的按身价推算）+ 老合同（第二赛季起）+ 续约涨薪
// 每周关周报时 policyApplyWeekly 末尾 wagePayWeekly 扣（打开周报时 wagePrepareWeekly 先算好、周报显示）；
// 新界面任何扣款钱不够 → 付到 0 为止、记欠薪（updateBudget → wageRecordShortfall），连续欠薪 ≥4 周才触发预算崩盘
// 出售（转会窗「可出售套现」/ 终端球员档案）只挂牌：工资照付、钱不到账，下个转会窗开启时 wageProcessPendingSales 才生效

// 按身价推算的周薪（转会窗卡片 / 没记录时用）
function wageDefault(p) {
    if (!p) return 0;
    const W = WAGE_RULES;
    if (W.override[p.id] != null) return Math.max(W.min, W.override[p.id]);
    const r = W.potentialTags.includes(p.tag) ? W.rate.potential : W.rate.ready;
    return Math.max(W.min, Math.round((p.cost || 0) * r));
}
// 已签球员的周薪：优先签约时记下的谈判后周薪
function wageOfPlayer(id) {
    const rec = gameStats.playerWage && gameStats.playerWage[id];
    if (Number.isFinite(rec)) return rec;
    return wageDefault(transferBuyPlayers.find(b => b.id === id));
}
// 老合同（「可出售套现」里的高薪老将）：第二赛季起计，卖掉生效后不再付
function wageOldContracts() {
    if (gameStats.season < WAGE_RULES.oldContractsFromSeason) return 0;
    const sold = gameStats.squadSold || [];
    return Object.entries(WAGE_RULES.oldContracts).reduce((t, [id, w]) => t + (sold.includes(id) ? 0 : w), 0);
}
function wageBill() {
    if (!usesNewRules()) return 0;
    let w = wageOldContracts() + (gameStats.wageExtra || 0);
    for (const id of gameStats.signedPlayers || []) w += wageOfPlayer(id);
    w += injuryMedicalFee();   // 理疗团队周费（伤病卡选项，injury-system.js）
    return w;
}

// 主界面「开始比赛」右侧读数：周薪 €N万（为 0 时隐藏——第一赛季没有转会窗、也没有老合同）
function renderWageReadout() {
    const el = document.getElementById('wage-label');
    if (!el || !usesNewRules()) return;
    const bill = wageBill();
    el.classList.toggle('hidden', bill <= 0);
    const arrears = gameStats.wageArrears || 0;
    el.classList.toggle('is-arrears', arrears > 0);
    el.innerHTML = `<span class="wage-label-k">周薪</span><b>€${bill}万</b>`
        + (arrears > 0 ? `<span class="wage-label-arrears">欠薪 ${arrears} 周</span>` : '');
    el.title = arrears > 0 ? `已连续欠薪 ${arrears} 周` : '每周关周报时从预算里扣';
}

// 「一周」的标识：赛季×100 + 当前轮次。周报关闭（付工资）→ 预警扣款 → 随机事件 / 罚款 → 下一周开赛，这期间轮次不变，
// 所以同一周里的多次扣款不足只算一个欠薪周（gameStats.wageShortKey 记最近一个已计欠薪的周）
function wageWeekKey() { return (gameStats.season || 1) * 100 + (gameStats.round || 0); }

// 扣款不足 → 记欠薪（新界面：updateBudget 把预算扣到 0 后调这里；工资周结算付不起时也调这里）。
// 同一周只计一次：欠薪周数 +1、每周 球员 −3 信任 −2、连续 ≥2 周再 媒体 −2；连续 ≥ crashAt(4) 周 → 预算崩盘结局
function wageRecordShortfall(unpaid, text) {
    if (!usesNewRules() || gameStats.gameEnded) return;
    const key = wageWeekKey();
    if (gameStats.wageShortKey === key) { renderWageReadout(); return; }   // 本周已经算过欠薪，不重复扣分
    gameStats.wageShortKey = key;
    gameStats.wageArrears = (gameStats.wageArrears || 0) + 1;
    const A = WAGE_RULES.arrears;
    const eff = policyAddEffects({}, A.each);
    if (gameStats.wageArrears >= A.streakFrom) policyAddEffects(eff, A.streak);
    choiceHistory.push({
        round: gameStats.round,
        eventName: '欠薪',
        optionText: `${text || `一笔支出差 €${unpaid}万 付不出`}（已连续欠薪 ${gameStats.wageArrears} 周）`,
        effects: eff,
        kind: 'event'
    });
    for (const [k, v] of Object.entries(eff)) {
        updateStat(k, v);
        if (gameStats.gameEnded) break;
    }
    renderWageReadout();
    if (!gameStats.gameEnded && gameStats.wageArrears >= (A.crashAt || 4)) showEnding('budgetCrash');
}

// 打开周报时先算好本周工资（周报上显示「本周工资 −€X万」），关周报时 wagePayWeekly 按同一个数扣，保证显示 = 实际
let wagePending = null;
function wagePrepareWeekly() {
    wagePending = null;
    if (!usesNewRules()) return;
    const bill = wageBill();
    const key = wageWeekKey();
    // 关周报时 policyApplyWeekly 先把方针的预算变动入账、再付工资，所以这里要把它算进去（正数在信任<15 时减半，同 updateBudget）
    const ps = ensurePolicyState();
    let adj = (ps && ps.pendingSettle && ps.pendingSettle.budget) || 0;
    if (adj > 0 && gameStats.trust > 0 && gameStats.trust < 15) adj = Math.floor(adj / 2);
    const budgetAtPay = Math.max(0, gameStats.budget + adj);
    // 预警扣款（关周报时在工资之后入账）先从可付工资的钱里预留，见 wageWarningDue
    const short = bill > 0 && budgetAtPay - wageWarningDue() < bill;
    const arrearsAfter = short ? (gameStats.wageShortKey === key ? gameStats.wageArrears : (gameStats.wageArrears || 0) + 1) : 0;
    wagePending = { key, bill, short, arrearsAfter };
}
// 周报里的一行（样式同「当前效果」行；欠薪时整行红字）。周薪为 0 时不显示
function wageWeeklyReportHtml() {
    if (!wagePending || wagePending.bill <= 0) return '';
    const w = wagePending;
    return `<div class="news-effects news-wage${w.short ? ' news-wage-arrears' : ''}"><span class="news-effects-label">本周工资</span> −€${w.bill}万${w.short ? `（欠薪 ${w.arrearsAfter} 周）` : ''}</div>`;
}

// 本周关周报时预警会扣掉的预算（applyWarningEffects 同一套判定；第 38 轮那周不走预警）。
// 2026-12-25 试玩发现：预警扣款排在付工资之后，付完工资再被预警扣到 0 会记「欠薪 1 周」，
// 周报却没写；而且下周工资一付清计数又归零，永远到不了崩盘线、却每周都扣球员和信任。
// 现在付工资时先把这笔钱留出来：钱不够就算工资欠薪（连续计数正常累积），预警再扣到 0 时同周不重复记。
function wageWarningDue() {
    if (typeof warningDeltaRules === 'undefined' || gameStats.round >= 38) return 0;
    let due = 0;
    for (const rule of warningDeltaRules) {
        const level = rule.critical.pred() ? rule.critical : rule.crisis.pred() ? rule.crisis : null;
        if (level && level.delta.budget < 0) due -= level.delta.budget;
    }
    return due;
}
// 每周付工资：付得起全额扣（连续欠薪清零）；付不起付到 0，差额记欠薪（wageRecordShortfall）
function wagePayWeekly() {
    if (!usesNewRules() || gameStats.gameEnded) return;
    const key = wageWeekKey();
    const bill = (wagePending && wagePending.key === key) ? wagePending.bill : wageBill();
    wagePending = null;
    if (bill <= 0) { gameStats.wageArrears = 0; renderWageReadout(); return; }
    const avail = gameStats.budget - wageWarningDue();   // 预警扣款先留出来
    if (avail >= bill) {
        updateBudget(-bill);
        gameStats.wageArrears = 0;
    } else {
        const paid = Math.max(0, avail);
        if (paid > 0) updateBudget(-paid);
        wageRecordShortfall(bill - paid, `本周工资 €${bill}万，只付出 €${paid}万`);
    }
    renderWageReadout();
}

// 还有没有「下一个转会窗」：第五赛季冬窗（或代替它的「冬窗无预算」）过后就没有了，此后不再接受挂牌
function transferHasNextWindow() {
    if (gameStats.difficulty === 'easy') return false;   // 简单只踢第一赛季，没有转会窗
    return !(gameStats.season >= 5 && gameStats.winterWindowDone);
}
function wageIsListed(kind, id) {
    return (gameStats.pendingSales || []).some(s => s.kind === kind && s.id === id);
}
// 挂牌：只记下来，下个转会窗开启时生效（工资照付、钱不到账）
function wageListSale(kind, id, price, name) {
    // 已无下个转会窗时也照常记成待出售（手机球员页与转会窗「可出售套现」一样）：只是不会再生效——不到账、照付周薪
    if (wageIsListed(kind, id)) return false;
    if (!Array.isArray(gameStats.pendingSales)) gameStats.pendingSales = [];
    gameStats.pendingSales.push({ kind, id, price, s: gameStats.season, r: gameStats.round });
    choiceHistory.push({
        round: gameStats.round, eventName: '球员交易',
        optionText: `出售${name}（下个转会窗生效，届时到账 €${price}万）`,
        effects: {}, kind: 'special'
    });
    return true;
}
// 下个转会窗开启（openTransferMarket 开头；第五赛季「冬窗无预算」卡代替冬窗时也算）：挂牌的出售一起生效
// 返回本次生效的 [{name, price}]，给转会窗里的提示条用
function wageProcessPendingSales() {
    if (!usesNewRules()) return [];
    const list = gameStats.pendingSales || [];
    gameStats.pendingSales = [];
    const done = [];
    for (const s of list) {
        if (s.kind === 'player') {
            if (!(gameStats.signedPlayers || []).includes(s.id)) continue;
            const p = transferBuyPlayers.find(b => b.id === s.id);
            sellScoutPlayerNow(s.id, s.price);
            done.push({ name: p ? p.name : s.id, price: s.price });
        } else if (s.kind === 'squad') {
            const sp = transferSellPlayers.find(x => x.id === s.id);
            if (!sp || (gameStats.squadSold || []).includes(s.id)) continue;
            if (!Array.isArray(gameStats.squadSold)) gameStats.squadSold = [];
            gameStats.squadSold.push(s.id);
            for (const [k, v] of Object.entries(sp.effects)) {
                if (k === 'budget') updateBudget(v); else updateStat(k, v);
                if (gameStats.gameEnded) break;
            }
            choiceHistory.push({
                round: gameStats.round, eventName: '球员交易',
                optionText: `${sp.name}离队（出售生效，套现 €${sp.effects.budget}万）`,
                effects: sp.effects, kind: 'special'
            });
            done.push({ name: sp.name, price: sp.effects.budget });
        }
    }
    renderWageReadout();
    return done;
}

// ---------- 面板 ----------

function renderPolicyPanel() {
    const area = document.getElementById('policy-area');
    if (!area || !usesNewRules()) return;
    const ps = ensurePolicyState();
    renderWageReadout();   // 「开始比赛」右侧的周薪读数随面板一起刷新（updateScoreboard 末尾会调到这里）
    const round = Number.isFinite(gameStats.round) ? gameStats.round : 0;
    const seasonOver = round >= 38;

    // 周次标签（开始比赛按钮左边）
    const weekEl = document.getElementById('week-label');
    if (weekEl) {
        weekEl.innerHTML = seasonOver
            ? '赛季收官'
            : `第 <b>${Math.floor(round / 2) + 1}</b> 周<span class="week-of">/19</span>`;
    }

    const panel = document.getElementById('policy-panel');
    const agendaEl = document.getElementById('agenda-card');
    const pending = ps.agendaPending && AGENDA_CARDS.find(c => c.id === ps.agendaPending.id);
    area.classList.toggle('has-agenda', !!pending);
    panel.classList.toggle('hidden', !!pending);
    agendaEl.classList.toggle('hidden', !pending);

    if (pending) {
        const a = ps.agendaPending;
        agendaEl.innerHTML = `
            <div class="agenda-tag">警戒 ${POLICY_LABEL_FULL[a.stat]} ${a.value}</div>
            <div class="agenda-title">${pending.title}</div>
            <p class="agenda-desc">${pending.description}</p>
            <div class="agenda-options">
                ${pending.options.map((o, i) => {
                    const ok = policyOptionAffordable(o);
                    return `<button class="agenda-opt" data-agenda-opt="${i}"${ok ? '' : ' disabled'}>
                        <span class="agenda-opt-text">${o.text}</span>
                        <span class="agenda-opt-eff">${ok ? policyFmtEffects(o.effects, 'short') : '预算不足'}</span>
                    </button>`;
                }).join('')}
            </div>`;
        return;
    }

    const locked = seasonOver || !!gameStats.gameEnded;
    const rows = POLICY_RULES.groups.map(g => {
        const k = g.key;
        const lockLeft = ps.lock[k];
        const rowLocked = locked || lockLeft > 0;
        const sub = '';   // 2026-12-25 用户：每组名下不再写「N周后可以再次修改」，只在表头写
        const btns = g.options.map((o, i) => {
            const sel = ps.policy[k] === i;
            const cls = ['policy-opt', sel ? 'is-sel' : '', i === 1 ? 'is-mid' : 'is-side'].filter(Boolean).join(' ');
            const eff = policyFmtEffects(o.effects, 'short') || '<span class="pe-none">无</span>';
            return `<button class="${cls}" data-policy-group="${k}" data-policy-opt="${i}"${rowLocked && !sel ? ' disabled' : ''}${rowLocked ? ' aria-disabled="true"' : ''}>
                <span class="policy-opt-name">${o.label}</span><span class="policy-opt-eff">${eff}</span>
            </button>`;
        }).join('');
        return `<div class="policy-row${rowLocked ? ' is-locked' : ''}">
            <div class="policy-row-name">${g.name}${sub}</div>
            <div class="policy-opts">${btns}</div>
        </div>`;
    }).join('');
    document.getElementById('policy-rows').innerHTML = rows;

    // 报头右侧：下次修改倒计时（按周计；取最先解锁的那组）
    const hintEl = document.getElementById('policy-head-hint');
    if (hintEl) {
        const locks = POLICY_RULES.groups.map(g => ps.lock[g.key]).filter(n => n > 0);
        hintEl.textContent = locked ? ''
            : locks.length ? `${Math.min(...locks)}周后可以再次修改`
            : '下次修改：随时';
    }

    const totalEl = document.getElementById('policy-total');
    if (locked) {
        totalEl.innerHTML = `<span class="policy-total-label">${seasonOver ? '本赛季联赛已结束' : '任期已结束'}</span>`;
    } else {
        const proj = policyFmtEffects(policyWeeklyEffects(ps.policy), 'short');
        totalEl.innerHTML = `<span class="policy-total-label">预计每周</span>${proj || '<span class="pe-none">无变化</span>'}`;
    }
}

// 面板点击（委托；面板只在新界面存在）
(function bindPolicyPanel() {
    const area = document.getElementById('policy-area');
    if (!area) return;
    area.addEventListener('click', e => {
        const agendaBtn = e.target.closest('[data-agenda-opt]');
        if (agendaBtn) {
            if (!agendaBtn.disabled) policyChooseAgenda(Number(agendaBtn.dataset.agendaOpt));
            return;
        }
        const btn = e.target.closest('[data-policy-group]');
        if (!btn || btn.disabled || btn.getAttribute('aria-disabled') === 'true') return;
        const ps = ensurePolicyState();
        if (!ps || ps.agendaPending || gameStats.gameEnded || gameStats.round >= 38) return;
        const k = btn.dataset.policyGroup;
        if (ps.lock[k] > 0) return;
        ps.policy[k] = Number(btn.dataset.policyOpt);
        renderPolicyPanel();
    });
})();
