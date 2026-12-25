// ===== 新界面·球员伤病 =====
// 只在新界面生效（usesNewRules()）；旧界面所有入口都返回「健康 / 0 / 1」，行为不变。
// 数值与文案在 injuryContent.js（INJURY_RULES / INJURY_PARTS / INJURY_TEXT），sim/sim_policy.js 读同一份做验证。
//
// 挂在哪里（都是调用点的一行）：
//   关周报（event-flow closeResultBtn，policyApplyWeekly 之后）→ injuryWeekly()        伤停倒计时 / 复出 / 掷新伤 / 排伤病卡
//   赛后随机事件（event-flow showRandomEvents）                → injuryPrependCard(list) 有待出的伤病卡就排在最前
//   事件选项点击（event-flow showNextRandomEvent）             → option.onPick()        伤病卡选项的效果
//   欧战淘汰赛「全力争胜」（europe-system playUclKnockout）     → injuryOnPush()
//   赛季末成长 +1（event-flow doSeasonEnd）                    → injurySkipsGrowth(id)  本赛季重伤过 → 不 +1
//   新赛季（event-flow startNewSeason）                        → injuryOnNewSeason()    休赛期伤停 −6（理疗团队长期有效，只能在名单里解雇）
//   胜率（game-core getWinRate / europe-system uclPlayerMod）  → injuryLoad()           伤停折损
//   欧战加成（uclBigMatchMod / uclGrowthWinBonus / squadUclTagCount）→ injuryActive(id) 伤员不计
//   周薪（policy-system wageBill）                             → injuryMedicalFee()     理疗团队周费
//   读档 / 新游戏（policy-system policyOnLoad / resetPolicyForNewGame）→ injuryOnLoad()
// 对外接口（终端球员列表 / 档案页 / 出售定价用）：playerInjuryStatus(id) / injurySellFactor(id) / playerConstitution(id) / playerReinjuryWatch(id)
//
// 状态全在 gameStats.injuryState（新游戏为 null，ensureInjuryState 按需补齐；随存档走）：
//   week                 本局累计「伤病周」序号（每次关周报 +1，跨赛季累加）
//   injuries {id: {level, part, weeksLeft, weeksTotal, s, r, penalty}}   正在伤停的球员（level 0 轻 / 1 中 / 2 重）
//   log [{id, level, s, r, weeks}]   伤病史（挂牌价的伤病史系数按其中重伤次数算）
//   returned {id: {week, numb}}      最近一次复出的周（复出观察期；numb = 打封闭提前复出）
//   severeSeasons {id: [赛季…]}      重伤过的赛季（季末不长成长值）
//   pushUntil                        「全力争胜」加成持续到第几周（含）
//   medical null | {s, r}            理疗团队（第 s 赛季第 r 轮聘请；长期有效，直到在手机球员名单「解雇」）
//   cardLast / cardPending {id}      伤病卡冷却 / 待出的伤病卡
//   unseen                           手机「球员」图标红点（有新伤 / 复出且还没点开看）

const INJURY_EURO_ALIVE = ['group', 'r16', 'qf', 'sf', 'final'];

function ensureInjuryState() {
    if (!usesNewRules()) return null;
    let st = gameStats.injuryState;
    if (!st || typeof st !== 'object') st = gameStats.injuryState = {};
    ['injuries', 'returned', 'severeSeasons'].forEach(f => { if (!st[f] || typeof st[f] !== 'object' || Array.isArray(st[f])) st[f] = {}; });
    if (!Array.isArray(st.log)) st.log = [];
    if (!Number.isFinite(st.week)) st.week = 0;
    if (!Number.isFinite(st.pushUntil)) st.pushUntil = 0;
    if (!Number.isFinite(st.cardLast)) st.cardLast = -99;
    if (st.medical === undefined) st.medical = null;
    if (st.cardPending === undefined) st.cardPending = null;
    st.unseen = !!st.unseen;
    return st;
}

// ---------- 小工具 ----------

function injuryFill(tpl, vars) {
    return String(tpl || '').replace(/\{(\w+)\}/g, (m, k) => (vars[k] != null ? vars[k] : m));
}
function injuryPlayerDef(id) { return transferBuyPlayers.find(b => b.id === id); }
function injuryConstitutionKey(id) {
    const R = INJURY_RULES;
    if (R.constitution[id]) return R.constitution[id];
    const p = injuryPlayerDef(id);
    return p && R.youngTags.includes(p.tag) ? 'young' : 'normal';
}
function injuryEuroAlive() {
    return !!gameStats.hasUCL && INJURY_EURO_ALIVE.includes(gameStats.uclStage);
}
function injuryHistoryPush(eventName, optionText, effects) {
    choiceHistory.push({ round: gameStats.round, eventName, optionText, effects: effects || {}, kind: 'special' });
}
function injuryApply(eff) {
    for (const [k, v] of Object.entries(eff || {})) {
        if (!v) continue;
        updateStat(k, v);
        if (gameStats.gameEnded) return;
    }
}

// ---------- 对外接口 ----------

// 伤停状态：健康（含复出观察期）返回 null
function playerInjuryStatus(id) {
    if (!usesNewRules()) return null;
    const st = gameStats.injuryState;
    const x = st && st.injuries && st.injuries[id];
    if (!x || !(gameStats.signedPlayers || []).includes(id)) return null;
    const L = INJURY_RULES.levels[x.level] || INJURY_RULES.levels[0];
    return {
        level: L.key,                 // 'minor' | 'moderate' | 'severe'
        label: L.label,               // 轻伤 / 中伤 / 重伤
        part: x.part,                 // 伤情文案
        note: x.part,                 // （同 part，档案页旧字段名）
        weeksLeft: x.weeksLeft,       // 还要缺席几周（≥1）
        weeks: x.weeksLeft,           // （同 weeksLeft，档案页旧字段名）
        weeksTotal: x.weeksTotal,     // 本次伤停总周数
        returnText: x.weeksLeft <= 1 ? '预计下周复出' : `预计 ${x.weeksLeft} 周后复出`,
        penalty: x.penalty,           // 伤停期间计入胜率的球员数值折损
        sellFactor: injurySellFactor(id),
        since: { s: x.s, r: x.r }
    };
}
function injuryActive(id) { return !!playerInjuryStatus(id); }

// 复出观察期（复出后 INJURY_RULES.relapse.weeks 周内；旧伤复发概率翻倍 / 打封闭 ×3）
function playerReinjuryWatch(id) {
    if (!usesNewRules()) return false;
    const st = gameStats.injuryState;
    const r = st && st.returned && st.returned[id];
    return !!r && !injuryActive(id) && st.week - r.week < INJURY_RULES.relapse.weeks;
}

// 挂牌价系数 = 伤情系数（轻 1 / 中 0.85 / 重 0.6）× 伤病史系数（每次重伤 ×0.9，下限 0.7）
function injurySellFactor(id) {
    if (!usesNewRules()) return 1;
    const S = INJURY_RULES.sell;
    const st = gameStats.injuryState;
    if (!st) return 1;
    const x = st.injuries && st.injuries[id];
    const cur = x && (gameStats.signedPlayers || []).includes(id) ? (S[(INJURY_RULES.levels[x.level] || {}).key] ?? 1) : 1;
    const severeN = (st.log || []).filter(e => e.id === id && e.level === 2).length;
    const hist = Math.max(S.historyFloor, Math.pow(S.historyEach, severeN));
    return Math.round(cur * hist * 100) / 100;
}

// 体质：只返回需要在档案页写明的两档（玻璃体质 / 体检存疑），其余 null
function playerConstitution(id) {
    if (!usesNewRules()) return null;
    const t = INJURY_RULES.constitutionTypes[INJURY_RULES.constitution[id]];
    return t && t.show ? { label: t.label, note: t.note } : null;
}

// 伤停折损：伤员签约加成之和（× factor），封顶 cap；旧界面恒 0
function injuryLoad() {
    if (!usesNewRules()) return 0;
    const st = gameStats.injuryState;
    if (!st || !st.injuries) return 0;
    let sum = 0;
    for (const id of gameStats.signedPlayers || []) {
        const x = st.injuries[id];
        if (x) sum += x.penalty || 0;
    }
    return Math.min(INJURY_RULES.penalty.cap, sum);
}

// 理疗团队周费（计入 wageBill）
function injuryMedicalFee() {
    if (!usesNewRules()) return 0;
    const st = gameStats.injuryState;
    return st && st.medical ? INJURY_RULES.card.medical.weeklyFee : 0;
}

// 本赛季重伤过 → 季末成长值不 +1
function injurySkipsGrowth(id) {
    if (!usesNewRules()) return false;
    const st = gameStats.injuryState;
    const list = st && st.severeSeasons && st.severeSeasons[id];
    return Array.isArray(list) && list.includes(gameStats.season);
}

// ---------- 概率与受伤 ----------

function injuryProbability(id) {
    const R = INJURY_RULES;
    const st = ensureInjuryState();
    const ct = R.constitutionTypes[injuryConstitutionKey(id)] || R.constitutionTypes.normal;
    let p = R.base * ct.mult;
    const ps = ensurePolicyState();
    if (ps && R.locker[ps.applied.locker] != null) p *= R.locker[ps.applied.locker];
    if (injuryEuroAlive()) p *= R.euroAlive;
    if (st.week <= st.pushUntil) p *= R.push.mult;
    const low = R.lowPlayer.find(l => gameStats.player < l.below);
    if (low) p *= low.mult;
    const ret = st.returned[id];
    if (ret && st.week - ret.week < R.relapse.weeks) p *= ret.numb ? R.card.numb.relapseMult : R.relapse.mult;
    if (st.medical) p *= R.card.medical.mult;
    return Math.min(R.pCap, p);
}

function injuryCreate(id, forceSevere) {
    const R = INJURY_RULES;
    const st = ensureInjuryState();
    const p = injuryPlayerDef(id);
    if (!p) return null;
    const ct = R.constitutionTypes[injuryConstitutionKey(id)] || R.constitutionTypes.normal;
    let level = 2;
    if (!forceSevere) {
        const probs = R.levels.map(l => l.prob);
        probs[2] += ct.severeShift; probs[0] -= ct.severeShift;
        const x = Math.random();
        level = x < probs[0] ? 0 : x < probs[0] + probs[1] ? 1 : 2;
    }
    const L = R.levels[level];
    let weeks = L.weeks[0] + Math.floor(Math.random() * (L.weeks[1] - L.weeks[0] + 1));
    if (st.medical && level > 0) weeks = Math.max(1, weeks - R.card.medical.weekCut);
    const parts = INJURY_PARTS[L.key] || ['伤病'];
    const part = parts[Math.floor(Math.random() * parts.length)];
    const rec = {
        level, part, weeksLeft: weeks, weeksTotal: weeks, s: gameStats.season, r: gameStats.round,
        penalty: Math.max(0, Math.round(((p.effects && p.effects.player) || 0) * R.penalty.factor))
    };
    st.injuries[id] = rec;
    delete st.returned[id];
    st.log.push({ id, level, s: rec.s, r: rec.r, weeks });
    if (level === 2) {
        const arr = st.severeSeasons[id] || (st.severeSeasons[id] = []);
        if (!arr.includes(gameStats.season)) arr.push(gameStats.season);
    }
    st.unseen = true;
    const vars = { name: p.name, level: L.label, part, weeks };
    injuryHistoryPush(forceSevere ? '伤病 · 旧伤复发' : '伤病', injuryFill(INJURY_TEXT.historyInjury, vars), L.hit);
    injuryApply(L.hit);
    return rec;
}

// 每周（关周报时，policyApplyWeekly 之后）：倒计时 → 复出 → 掷新伤 → 排伤病卡
function injuryWeekly() {
    if (!usesNewRules() || gameStats.gameEnded) return;
    const R = INJURY_RULES;
    const st = ensureInjuryState();
    st.week += 1;
    const signed = gameStats.signedPlayers || [];
    // 已离队（卖掉 / 剧情移出）的球员：清掉伤停记录
    for (const id of Object.keys(st.injuries)) if (!signed.includes(id)) delete st.injuries[id];

    // 1) 倒计时与复出
    for (const id of Object.keys(st.injuries)) {
        const x = st.injuries[id];
        x.weeksLeft -= 1;
        if (x.weeksLeft > 0) continue;
        delete st.injuries[id];
        st.returned[id] = { week: st.week, numb: false };
        st.unseen = true;
        const p = injuryPlayerDef(id);
        const name = p ? p.name : id;
        const eff = x.level === 2 ? R.severeReturn : {};
        injuryHistoryPush('伤愈复出', injuryFill(INJURY_TEXT.historyReturn, { name }), eff);
        if (x.level >= 1 && typeof pushForumThread === 'function') pushForumThread(INJURY_TEXT.forumReturn, { score: '', goals: 0, opp: name, line: '' });
        injuryApply(eff);
        if (gameStats.gameEnded) { updateInjuryDot(); return; }
    }

    // 2) 新伤（联赛已踢完的那一周不再掷）
    const fresh = [];
    if (gameStats.round < 38) {
        for (const id of signed) {
            if (st.injuries[id]) continue;
            if (!injuryPlayerDef(id)) continue;
            const ret = st.returned[id];
            const pr = injuryProbability(id);
            if (Math.random() >= pr) continue;
            const relapseNumb = !!(ret && ret.numb && st.week - ret.week < R.relapse.weeks);   // 打封闭后复发 → 必为重伤
            const rec = injuryCreate(id, relapseNumb);
            if (rec) fresh.push({ id, level: rec.level });
            if (gameStats.gameEnded) { updateInjuryDot(); return; }
        }
    }

    // 3) 伤病卡：本周新出现中伤 / 重伤 → 取最重的一个（冷却期内不出）
    const serious = fresh.filter(f => f.level >= 1).sort((a, b) => b.level - a.level);
    if (serious.length && !st.cardPending && st.week - st.cardLast >= R.card.cooldownWeeks) {
        st.cardPending = { id: serious[0].id };
        st.cardLast = st.week;
    }
    updateInjuryDot();
}

// 欧战淘汰赛「全力争胜」：之后 push.weeks 周受伤概率 ×push.mult
function injuryOnPush() {
    if (!usesNewRules()) return;
    const st = ensureInjuryState();
    st.pushUntil = Math.max(st.pushUntil, st.week + INJURY_RULES.push.weeks);
}

// 新赛季：休赛期伤停 −offseasonHeal 周；清掉跨季无意义的状态（理疗团队长期有效，不清）
function injuryOnNewSeason() {
    if (!usesNewRules()) return;
    const st = ensureInjuryState();
    for (const id of Object.keys(st.injuries)) {
        const x = st.injuries[id];
        x.weeksLeft -= INJURY_RULES.offseasonHeal;
        if (x.weeksLeft <= 0) delete st.injuries[id];
    }
    st.returned = {};
    st.cardPending = null;
    st.pushUntil = 0;
    updateInjuryDot();
}

// ---------- 伤病卡「队医的报告」----------
// 走随机事件弹窗（普通「突发」卡）：动态写进 randomEvents.injuryReport，选项效果在 option.onPick 里处理
function injuryPrependCard(list) {
    list = Array.isArray(list) ? list : [];
    if (!usesNewRules()) return list;
    const st = ensureInjuryState();
    const pend = st.cardPending;
    if (!pend) return list;
    st.cardPending = null;
    const x = st.injuries[pend.id];
    if (!x || x.level < 1 || !(gameStats.signedPlayers || []).includes(pend.id)) return list;
    randomEvents.injuryReport = injuryBuildCard(pend.id);
    return ['injuryReport'].concat(list);
}

function injuryBuildCard(id) {
    const R = INJURY_RULES, T = INJURY_TEXT.card;
    const st = ensureInjuryState();
    const p = injuryPlayerDef(id);
    const name = p ? p.name : id;
    const x = st.injuries[id];
    const L = R.levels[x.level];
    const cost = R.card.rushCost[L.key] || 0;
    const vars = { name, part: x.part, level: L.label, weeks: x.weeksLeft, cost };
    const opt = (key, extra) => {
        const o = Object.assign({ text: T.options[key].text + injuryFill(T.options[key].note, vars), effects: {} }, extra);
        const pick = o.onPick;
        o.onPick = () => { randomEventModal.classList.remove('injury-card'); pick(); };   // 印章 class 只属于这一张卡
        return o;
    };
    const still = () => st.injuries[id];
    return {
        title: T.title,
        description: injuryFill(T.description, vars),
        noHistory: true,
        injuryCard: true,   // 弹窗加 .injury-card → 印章显示「队医」（style.css）
        options: [
            opt('rush', {
                condition: () => gameStats.budget >= cost,
                onPick: () => {
                    const cur = still(); if (!cur) return;
                    const from = cur.weeksLeft, to = Math.max(1, Math.ceil(from / 2));
                    cur.weeksLeft = to;
                    injuryHistoryPush(T.title, injuryFill(T.options.rush.history, { name, from, to }), { budget: -cost });
                    updateBudget(-cost);
                }
            }),
            opt('medical', {
                condition: () => !st.medical,
                onPick: () => {
                    st.medical = { s: gameStats.season, r: gameStats.round };
                    const cur = still();
                    const from = cur ? cur.weeksLeft : 0;
                    const to = cur ? Math.max(1, from - R.card.medical.weekCut) : 0;
                    if (cur) cur.weeksLeft = to;
                    injuryHistoryPush(T.title, injuryFill(T.options.medical.history, { name, from, to }), {});
                    if (typeof renderWageReadout === 'function') renderWageReadout();
                }
            }),
            opt('numb', {
                condition: () => x.level === 1,
                onPick: () => {
                    if (still()) delete st.injuries[id];
                    st.returned[id] = { week: st.week, numb: true };
                    const eff = R.card.numb.effects;
                    injuryHistoryPush(T.title, injuryFill(T.options.numb.history, { name }), eff);
                    injuryApply(eff);
                    updateInjuryDot();
                }
            }),
            opt('wait', {
                onPick: () => {
                    const cur = still();
                    injuryHistoryPush(T.title, injuryFill(T.options.wait.history, { name, weeks: cur ? cur.weeksLeft : 0 }), {});
                }
            })
        ]
    };
}

// ---------- 医疗团队（手机球员名单末尾一行 + 解雇）----------

// 名单末尾的「医疗团队」行：已请理疗团队时才有（renderTerminalPlayersNew 末尾拼接）
function injuryMedicalRowHtml() {
    if (!usesNewRules()) return '';
    const st = gameStats.injuryState;
    if (!st || !st.medical) return '';
    const T = INJURY_TEXT.medicalRow;
    return `<div class="tpl-row tpl-medical">
            <span class="tpl-main">
                <span class="tpl-name">${T.name}</span>
                <span class="tpl-meta"><span class="tpl-k">周薪</span><span class="tpl-wage">€${INJURY_RULES.card.medical.weeklyFee}万</span></span>
                <span class="tpl-medical-eff">${T.effect}</span>
            </span>
            <span class="tpl-act"><button class="tpl-fire" data-medical-fire>${T.fire}</button></span>
        </div>`;
}

// 解雇确认框：复用挂牌确认框的纸件小卡（.pd-confirm），盖在手机屏上
function injuryMedicalFireConfirm() {
    const st = ensureInjuryState();
    if (!st || !st.medical) return;
    const phone = document.querySelector('#team-news-modal .terminal-phone');
    if (!phone) return;
    const old = phone.querySelector('.pd-confirm');
    if (old) old.remove();
    const T = INJURY_TEXT.medicalFire;
    const fee = INJURY_RULES.card.medical.weeklyFee;
    const box = document.createElement('div');
    box.className = 'pd-confirm';
    box.innerHTML = `<div class="pd-confirm-card" role="dialog" aria-label="${T.title}">
            <div class="pd-confirm-title">${T.title}</div>
            <div class="pd-confirm-price">${T.save} <b>€${fee}万</b></div>
            <div class="pd-confirm-note">${T.note}</div>
            <div class="pd-confirm-btns"><button class="pd-confirm-no">${T.no}</button><button class="pd-confirm-yes">${T.yes}</button></div>
        </div>`;
    phone.appendChild(box);
    box.querySelector('.pd-confirm-no').addEventListener('click', () => box.remove());
    box.addEventListener('click', e => { if (e.target === box) box.remove(); });
    box.querySelector('.pd-confirm-yes').addEventListener('click', () => {
        box.remove();
        injuryFireMedical();
        renderTerminalSection('players');
    });
}

// 解雇：立即停止收费、取消理疗效果；以后的伤病卡可以重新出现「请理疗团队」
function injuryFireMedical() {
    const st = ensureInjuryState();
    if (!st || !st.medical) return false;
    st.medical = null;
    injuryHistoryPush('医疗团队', injuryFill(INJURY_TEXT.medicalFire.history, { fee: INJURY_RULES.card.medical.weeklyFee }), {});
    if (typeof renderWageReadout === 'function') renderWageReadout();
    return true;
}

// 「解雇」按钮：委托在终端屏幕上（名单每次重绘都会换掉按钮）
(function bindMedicalFire() {
    const screen = document.getElementById('terminal-screen');
    if (!screen) return;
    screen.addEventListener('click', e => {
        const b = e.target.closest('[data-medical-fire]');
        if (!b) return;
        e.stopPropagation();
        injuryMedicalFireConfirm();
    });
})();

// ---------- 红点 / 读档 ----------

// 手机「球员」图标红点：有新伤 / 复出且还没点开球员档案
function updateInjuryDot() {
    const dot = document.querySelector('#phone-players-btn .tn-dot');
    if (!dot) return;
    const st = usesNewRules() ? gameStats.injuryState : null;
    dot.classList.toggle('hidden', !(st && st.unseen));
}
(function bindInjuryDot() {
    const btn = document.getElementById('phone-players-btn');
    if (!btn) return;
    btn.addEventListener('click', () => {
        const st = ensureInjuryState();
        if (st) st.unseen = false;
        updateInjuryDot();
    });
})();

// 读档 / 新游戏：补齐字段（旧存档没有 injuryState），刷新红点
function injuryOnLoad() {
    if (!usesNewRules()) return;
    ensureInjuryState();
    updateInjuryDot();
}
