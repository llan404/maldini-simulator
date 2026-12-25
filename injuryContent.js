// ===== 新界面·球员伤病（数值 + 文案）=====
// 只在「新界面」生效（usesNewRules()）；旧界面没有伤病。逻辑在 src/injury-system.js。
// ⚠ sim/sim_policy.js 直接读取本文件做蒙特卡洛验证——改这里的数值后请重跑：
//     node sim/sim_policy.js
// 单位：「周」= 点一次「开始比赛」（踢 2 轮联赛）。只有已签球员（gameStats.signedPlayers）会受伤；
// 高薪老将 / 球迷宠儿小将（转会窗「可出售套现」）不受伤。

const INJURY_RULES = {
    // 每名健康的已签球员，每周关周报时掷一次：
    //   p = base × 体质 × 更衣室方针 × 欧战 × 全力争胜 × 球员数值 × 复出观察 × 理疗团队，封顶 pCap
    base: 0.02,
    pCap: 0.15,

    // 体质（由卡面描述推定）。show:true 的两档在球员档案页写明（playerConstitution）
    constitutionTypes: {
        glass:   { label: '玻璃体质', mult: 3.0, severeShift: 0.07, show: true, note: '已有三次大伤史，受伤概率约是常人的三倍，且更容易伤得重' },
        medical: { label: '体检存疑', mult: 2.0, severeShift: 0.04, show: true, note: '体检报告不乐观，受伤概率约是常人的两倍' },
        veteran: { label: '老将',     mult: 1.5, severeShift: 0.03 },
        grinder: { label: '拼命',     mult: 1.3, severeShift: 0 },
        normal:  { label: '普通',     mult: 1.0, severeShift: 0 },
        young:   { label: '年轻',     mult: 0.8, severeShift: -0.02 }
    },
    constitution: {
        striker_glass: 'glass',      // 22 玻璃进攻手：「25岁却已经有过三次大伤」
        mid_steady: 'medical',       // 18 稳健型中场：「正是这份体检报告让你犹豫」
        cb_eng: 'veteran', striker_vet: 'veteran', cb_control: 'veteran',            // 35 / 35 / 33 岁
        striker_fr: 'veteran', maestro: 'veteran', dm_cro: 'veteran', cb_den: 'veteran', // OLD_PLAYER_IDS
        winger_amateur: 'grinder',   // 13「愿意为任何赛场机会拼命」
        cm_bel: 'grinder'            // 25「从不惜力……身体素质也略显不足」
    },
    youngTags: ['潜力股', '青训'],   // 表里没列、标签是这两个的 → 年轻；其余 → 普通

    // 更衣室方针 从严 / 常规 / 宽松（从严 = 作息训练管得严、少伤；宽松 = 训练量不足、多伤）
    locker: [0.8, 1.0, 1.25],
    euroAlive: 1.25,                 // 仍在欧战（未出局）的每一周
    push: { mult: 1.5, weeks: 2 },   // 欧战淘汰赛选「全力争胜」→ 之后 2 周
    lowPlayer: [{ below: 15, mult: 1.6 }, { below: 30, mult: 1.3 }],   // 球队「球员」数值低
    relapse: { weeks: 2, mult: 2.0 },  // 复出观察期：复出后 2 周内旧伤复发

    // 伤情分级：prob 为基础占比（体质的 severeShift 从轻伤挪到重伤）；weeks 为 [最少, 最多] 缺阵周数；
    // hit = 受伤当周一次性数值（真实入账）
    levels: [
        { key: 'minor',    label: '轻伤', prob: 0.65, weeks: [1, 1],  hit: {} },
        { key: 'moderate', label: '中伤', prob: 0.27, weeks: [2, 4],  hit: { player: -1 } },
        { key: 'severe',   label: '重伤', prob: 0.08, weeks: [6, 10], hit: { player: -3, fans: -2 } }
    ],
    severeReturn: { player: 1, fans: 1 },   // 重伤复出当周

    // 伤停折损：伤员签约加成 effects.player × factor 之和，封顶 cap；联赛与欧战胜率都按「球员数值 − 折损」算（名片数字不变）
    penalty: { factor: 1.0, cap: 20 },
    offseasonHeal: 6,                        // 跨赛季：剩余伤停周数 −6

    // 挂牌价系数（injurySellFactor）= 伤情系数 × 伤病史系数（每有过一次重伤 ×each，下限 floor）
    sell: { minor: 1, moderate: 0.85, severe: 0.6, historyEach: 0.9, historyFloor: 0.7 },

    // 「队医的报告」伤病卡：新出现中伤 / 重伤时，赛后弹一张（每周最多一张，距上一张 ≥ cooldownWeeks 周）
    card: {
        cooldownWeeks: 3,
        rushCost: { moderate: 150, severe: 300 },   // 加急治疗：本次缺阵周数减半（向上取整）
        medical: { mult: 0.7, weekCut: 1, weeklyFee: 10 },   // 理疗团队：受伤 ×0.7、中/重伤缺阵 −1 周；每周 €10万计入周薪；请一次长期有效，可在手机球员名单「解雇」
        numb: { effects: {}, relapseMult: 3 }   // 打封闭（仅中伤）：立刻复出（2026-12-25 用户：去掉球员+1 媒体−2）；观察期复发概率 ×3，复发必为重伤
    }
};

// 伤情文案（随机取一）
const INJURY_PARTS = {
    minor:    ['肌肉疲劳', '轻微扭伤', '腿筋不适', '小腿抽筋', '脚踝轻微挫伤'],
    moderate: ['大腿肌肉拉伤', '脚踝扭伤', '内收肌拉伤', '腹股沟拉伤', '膝盖挫伤'],
    severe:   ['膝盖韧带撕裂', '跖骨骨折', '跟腱伤', '半月板损伤', '肩关节脱位']
};

// 2026-12-25 用户定稿（卡面正文/选项注释/解雇说明）。占位符：{name} 球员名 / {part} 伤情 / {level} 轻伤·中伤·重伤 / {weeks} 缺阵周数 / {cost} 费用
const INJURY_TEXT = {
    card: {
        title: '队医的报告',
        description: '球队的队医找到你，拿出了{name}的伤情报告，他因为{part}缺席{weeks}周，你选择：',
        options: {
            rush:    { text: '送他去专科诊所加急治疗。', note: '（预算−€{cost}万，缺阵时长减半）',
                       history: '{name}送专科诊所加急治疗，缺阵 {from} 周 → {to} 周' },
            medical: { text: '请一支理疗团队长期跟队。', note: '（每周 €10万，受伤率 −30%，伤停 −1 周，医疗团队可在球员名单中解雇）',
                       history: '聘请理疗团队（长期，每周 €10万）；{name}缺阵 {from} 周 → {to} 周' },
            numb:    { text: '给他打一针封闭，下一场就上。', note: '（立刻复出，但旧伤复发风险大增）',
                       history: '{name}打封闭提前复出' },
            wait:    { text: '按队医的节奏来，别催他。', note: '',
                       history: '{name}按队医安排休养 {weeks} 周' }
        }
    },
    // 手机球员名单末尾的「医疗团队」一行（已请理疗团队时显示）+ 解雇确认框
    medicalRow: { name: '医疗团队', effect: '受伤率−30%，伤停−1周', fire: '解雇' },
    medicalFire: {
        title: '解雇医疗团队？',
        save: '每周节省',
        note: '解雇后不再支付周薪，理疗效果立即取消。',
        no: '取消', yes: '确认解雇',
        history: '解雇医疗团队（每周节省 €{fee}万，理疗效果取消）'
    },
    // 决策记录
    historyInjury: '{name} {level}（{part}），预计缺阵 {weeks} 周',
    historyReturn: '{name} 伤愈复出',
    historyRelapse: '{name} 旧伤复发',
    // 论坛复出帖（中伤 / 重伤复出时发；{opp} = 球员名）
    forumReturn: {
        broadcast: '{opp}伤愈归队，已经恢复合练。',
        replies: [
            '欢迎回来！',
            '这次可别再伤了。',
            '先替补慢慢找状态吧，别急着首发。',
            '回来得正是时候。',
            '工资照拿了这么久，该还债了。',
            '队医终于干了件人事。',
            '希望不是又一次假复出。',
            '养好了就是最好的引援。'
        ]
    }
};
