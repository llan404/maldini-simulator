// ===== 新界面·方针与议程卡（数值 + 文案）=====
// 只在「新界面」生效（旧界面仍是八个决策事件 + 决策点）。逻辑在 src/policy-system.js。
// ⚠ sim/sim_policy.js 直接读取本文件做蒙特卡洛验证——改这里的数值后请重跑：
//     node sim/sim_policy.js
// 单位：「周」= 点一次「开始比赛」（踢 2 轮联赛），与周报一致。

const POLICY_RULES = {
    // 例行消耗：每周四项各 −1（方针全放「常规」时，一个赛季约 −19）。
    // 已经低于 drainFloor 的数值不再扣——它已经在吃预警衰减了，避免双重惩罚把人拖进死循环
    weeklyDrain: { trust: -1, media: -1, fans: -1, player: -1 },
    drainFloor: 30,
    // 这些难度不扣例行消耗：困难初始只有 40、离警戒线只差 10 点，胜率又低（多输球 → 球迷 −2、排名靠后 → 信任 −1），
    // 输球本身就是消耗。sim：困难照扣的话「合理轮换」五季存活 0%；不扣时存活 100%、第一季任务约 60–75%、五季全通约 1%
    // （旧界面困难为 97% / 56% / 0%）
    noDrainDifficulties: ['hard'],

    // 三组方针，每组三档：左 / 常规 / 右。效果每周结算一次。
    // 两端都是「取舍」：涨 3 必掉 2（sim 验证：+3/−1 时固定一套不动就是最优解，+3/−3 时又太难）。
    // 资金一档 = 100 万换 2 点球员状态（与旧界面「合同谈判·宽松」的 50 万/点同价）。
    //   试过削成 +1：偏重球员反而更强（钱省下来去转会窗买人更划算），均衡玩法变弱，故保持 +2；
    // 预算付不起「投入」时，这一档本周不执行（方针本身不会把预算扣成负数）
    groups: [
        {
            key: 'voice', name: '对外口径',
            options: [
                { label: '低调', effects: { trust: 3, media: -2 } },
                { label: '常规', effects: {} },
                { label: '高调', effects: { media: 3, trust: -2 } }
            ]
        },
        {
            key: 'locker', name: '更衣室',
            options: [
                { label: '从严', effects: { fans: 3, player: -2 } },
                { label: '常规', effects: {} },
                { label: '宽松', effects: { player: 3, fans: -2 } }
            ]
        },
        {
            key: 'funds', name: '资金管理',
            options: [
                { label: '节流', effects: { budget: 100, player: -1 } },
                { label: '常规', effects: {} },
                { label: '投入', effects: { budget: -100, player: 2 } }
            ]
        }
    ],

    // 改过的那一组，开赛后锁定这么多周
    lockWeeks: 3,

    // 排名 → 董事会（每周按赛后排名结算）
    rank: { top: 4, topEffects: { trust: 1 }, bottomFrom: 11, bottomEffects: { trust: -1 } },

    // 每场联赛 → 球迷（旧界面是 胜+5 / 负−5）；媒体高于 80 时用 mediaHigh 这一套
    match: {
        win: { fans: 2 }, draw: {}, loss: { fans: -2 },
        mediaHighAbove: 80,
        mediaHigh: { win: { fans: 4 }, draw: { fans: -2 }, loss: { fans: -4 } }
    },

    // 连胜 / 连败（平局打断）每满 N 场 → 媒体
    streak: { len: 3, win: { media: 3 }, loss: { media: -3 } },

    // 软上限：数值高于 above 的部分，涨幅按 factor 折算（向下取整）
    softCap: { above: 80, factor: 0.5 },

    // 议程卡（目前只在警戒时出）：任一数值低于 threshold，且该项距上次出卡 ≥ statCooldownWeeks 周、
    // 距任意一张卡 ≥ globalCooldownWeeks 周 → 下一周开赛前出一张该项的卡（同时低于线时取最低的一项）
    agenda: { threshold: 30, statCooldownWeeks: 3, globalCooldownWeeks: 1 }
};

// ===== 球员工资（新界面专用；逻辑在 src/policy-system.js 的「球员工资」一节）=====
// 单位：万欧 / 周。每周关周报时随 policyApplyWeekly 一起扣（打开周报时 wagePrepareWeekly 先算好，周报上显示「本周工资」一行）。
// sim/sim_policy.js 也读这里——改数值后重跑。
const WAGE_RULES = {
    // 周薪 = 身价 × 费率（四舍五入），不低于 min。潜力股 / 青训用 potential，其余（即战力 / 高风险 / 回归）用 ready
    // 2026-12-25 试玩后调整：潜力股 0.6% → 0.8%，最低 3 → 5（含剧情定价，所有人都不低于 min）
    rate: { ready: 0.01, potential: 0.008 },
    potentialTags: ['潜力股', '青训'],
    min: 5,
    // 剧情球员单独定价（卡面描述里写了工资高低的；低于 min 的按 min）
    override: { striker_fr: 20, cb_eng: 15, maestro: 60, cm_youth_it: 3, striker_vet: 70 },
    // 老合同：第二赛季起每周 25（试玩后由 15 上调），没有到期；挂在转会窗「可出售套现」的「高薪老将」身上，卖掉（下个转会窗生效）后不再付
    oldContracts: { veteran: 25 },
    oldContractsFromSeason: 2,
    // 欠薪：预算付到 0 为止，不够的部分记欠薪（工资周结算、预警扣钱、罚款、签字费……任何扣款都一样，见 updateBudget）。
    // 同一周内多次不足只算一个欠薪周；每个欠薪周 each，连续 ≥ streakFrom 周再加 streak；工资付清后连续计数清零；
    // 连续欠薪 ≥ crashAt 周 → 预算崩盘结局
    arrears: { each: { player: -3, trust: -2 }, streakFrom: 2, streak: { media: -2 }, crashAt: 4 },
    // 签约谈判「提高薪资」：每次在原周薪基础上 +30%（按次累加），意向 +12；一次谈判最多 max 次
    raiseWage: { pct: 0.30, intent: 12, max: 3 },
    // 出售（新界面·手机球员页）：任何球员随时可挂牌，价 = 成交价 × sellRate（向上取整）；
    // 有球探求购并回复「我会考虑的」的按 × scoutRate；再乘伤病折价 injurySellFactor(id)（伤病系统提供，缺省 1）
    sale: { sellRate: 0.8, scoutRate: 1.1 }
};

// 「媒体高于 80」预警卡在新界面下的说明（数值跟随 POLICY_RULES.match.mediaHigh）
// ⚠ 下面的说明文字里写死了数值，改 POLICY_RULES 时一并改
const POLICY_TEXT = {
    mediaHighNote: '（媒体声望高于80，赢球会增加4点球迷满意度，输球和平局会相应扣除4和2点满意度。）'
    // 新界面的「数值说明」弹窗（statInfo 文案）2026-12-24 用户要求删除；旧界面仍用 game-core.js 的 statInfoTexts
};

// 议程卡：每项数值两张，轮流出现。文案题材沿用旧界面的八个决策事件。
const AGENDA_CARDS = [
    {
        id: 'agendaTrust1', stat: 'trust', title: '例会上的冷场',
        description: '董事会对你的信任跌到了谷底。周例会上没人接你的话，卡尔迪纳莱一直在看表。你决定：',
        options: [
            { text: '递交一份整改报告，把近期的问题全部揽到自己身上。', effects: { trust: 8, media: -4 } },
            { text: '主动退回一部分转会预算，表示你一定会精打细算。', effects: { trust: 7, budget: -300 } }
        ]
    },
    {
        id: 'agendaTrust2', stat: 'trust', title: '预算听证会',
        description: '下周的预算会议上，董事会准备重新评估你的权限，你仍然值得信任吗？你决定：',
        options: [
            { text: '带上球员代表一同出席，让更衣室为你背书。', effects: { trust: 8, player: -4 } },
            { text: '同意董事会上调季票价格的提案。', effects: { trust: 7, fans: -3 } }
        ]
    },
    {
        id: 'agendaMedia1', stat: 'media', title: '冷场的发布会',
        description: '你的发布会越来越冷清，记者们开始从别的渠道打听米兰的消息，报纸上的猜测一天比一天离谱。你决定：',
        options: [
            { text: '放出一条独家：下一笔引援的谈判细节。', effects: { media: 8, trust: -4 } },
            { text: '开放教练的训练课给媒体拍摄。', effects: { media: 6, player: -3 } }
        ]
    },
    {
        id: 'agendaMedia2', stat: 'media', title: '专访邀约',
        description: '《米兰体育报》想给你做一期长篇专访，条件是什么问题都可以问。你决定：',
        options: [
            { text: '接受专访，公开点名批评几名状态低迷的球员。', effects: { media: 8, player: -4 } },
            { text: '接受专访，但请公关团队事先审过全部问题。', effects: { media: 6, budget: -200 } }
        ]
    },
    {
        id: 'agendaFans1', stat: 'fans', title: '看台上的横幅',
        description: '南看台挂出了一条矛头直指管理层的横幅，内容尖锐，让管理层颜面尽失。你决定：',
        options: [
            { text: '下一场派出全部主力，给看台一个交代。', effects: { fans: 8, player: -4 } },
            { text: '讨好球迷，宣布下个主场的门票全部降价。', effects: { fans: 7, budget: -300 } }
        ]
    },
    {
        id: 'agendaFans2', stat: 'fans', title: '球迷见面会',
        description: '本地的球迷俱乐部提出想和管理层面对面谈一谈，地点就选在圣西罗外的酒吧。你决定：',
        options: [
            { text: '答应球迷，夏窗的引援会听取他们的意见。', effects: { fans: 8, trust: -4 } },
            { text: '谢绝媒体到场，只和球迷关起门来谈。', effects: { fans: 6, media: -3 } }
        ]
    },
    {
        id: 'agendaPlayer1', stat: 'player', title: '更衣室的沉默',
        description: '训练场上没人说话，球员们的眼神里看不到斗志，连教练组都开始互相埋怨。你决定：',
        options: [
            { text: '给全队放三天假，让大家喘口气。', effects: { player: 8, fans: -4 } },
            { text: '请运动心理团队进驻，挨个找球员谈话。', effects: { player: 6, budget: -200 } }
        ]
    },
    {
        id: 'agendaPlayer2', stat: 'player', title: '经纪人的电话',
        description: '几名主力的经纪人同时打来电话，球员们的心思已经不全在球场上了。你决定：',
        options: [
            { text: '给主力们提前续约，先稳住军心。', effects: { player: 8, budget: -400 } },
            { text: '让队长出面，在更衣室里把话说开。', effects: { player: 6, trust: -3 } }
        ]
    }
];
