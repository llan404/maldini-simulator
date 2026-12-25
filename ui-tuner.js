/* ============================================================================
   主界面版式微调器（仅本地调试用，不会进上线产物）
   ---------------------------------------------------------------------------
   用法：进入新界面主界面后，右下角会出现一个 🔧 按钮，点开即可：
     · 从下拉里选中某个物件（战报、名片、门票……），或直接在页面上点它
     · 拖滑块调「缩放 / 旋转 / 左右 / 上下」，页面实时变
     · 「复制 CSS」把当前所有改动导出成可直接贴进 style.css 的规则
   所有调整存在 localStorage，刷新后仍在；「全部重置」清空。

   ⚠ 坐标约定与 style.css 一致：左/宽用画布**宽度**的 %，上/高用画布**高度**的 %。
   ⚠ 工具接管旋转时会把 transform-origin 强制成 center（原 CSS 里回形针用的是
     远点原点，不直观），接管瞬间会自动补偿位置，画面不跳。
   ⚠ 本文件由 index.html 的 <!-- dev-tools --> 块加载，build.mjs 会把那段整体删掉。
   ========================================================================== */
(function () {
    'use strict';

    var KEY = 'acm_ui_tune_v3';   // v3：画布拉高为 402×874 比例，v2 及更早存的坐标已失效

    // sel: 选择器；name: 面板里显示的名字；h: 该元素的高度是 CSS 显式给的（需要一起缩放）
    var TARGETS = [
        { sel: '.deco-folder',    name: '文件夹（第一层）',   h: false },
        { sel: '.director-card',  name: '名片（整张）',       h: false },
        { sel: '.director-card-name',    name: '　└ 竖排姓名',  vars: ['--name-dx', '--name-dy'] },
        { sel: '.director-card-details', name: '　└ 右侧内容',  vars: ['--details-dx', '--details-dy'] },
        { sel: '.newspaper',      name: '战报（报纸）',       h: true  },
        { sel: '.deco-photo',     name: '照片 + 相框',       h: false },
        { sel: '.deco-ticket',    name: '门票',              h: false },
        { sel: '.deco-clasp',     name: '扣子（第四层）',     h: false },
        { sel: '.deco-clip-2',    name: '回形针 ②',          h: false },
        { sel: '.deco-clip-3',    name: '回形针 ③',          h: false },
        { sel: '.suspicion-card', name: '红鸟的不满',         h: false },
        { sel: '.policy-area',    name: '方针面板',           h: true  },
        { sel: '.match-bar',      name: '周次 + 开始比赛',    h: true  },
        { sel: '.phone',          name: '手机',              h: false },
        { sel: '.bottom-bar',     name: '底栏',              h: true  }
    ];

    // 名片专属变量：键 → [CSS 变量名, 单位, 默认值]（默认值须与 style.css 里的 fallback 一致）
    var CARD_VARS = { ar: ['--card-ar', '', 1.727], ts: ['--type-scale', '', 1], ns: ['--name-size', 'cqw', 11.4] };

    // 报纸的旋转只作用在纸面（::before）上，正文保持水平 —— 所以走变量而不是元素 transform
    var TILT = { sel: '.newspaper', prop: '--paper-tilt', def: -2.5 };

    var state = load();      // { 选择器: {left, top, width, height, rot}, __card: {ar, ts, ns} }
    var cur = null;          // 当前选中的 TARGETS 项
    var panel, ui = {};

    function load() { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; } }
    function save() { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {} }

    function desk() { return document.querySelector('.desk'); }
    function el(t) { return document.querySelector(t.sel); }
    function cfgOf(sel) { for (var i = 0; i < TARGETS.length; i++) if (TARGETS[i].sel === sel) return TARGETS[i]; return null; }

    // 从元素当前的计算样式量出几何，换算成画布百分比（左/宽参照宽，上/高参照高）
    function measure(node) {
        var d = desk(); if (!d || !node) return null;
        var W = d.getBoundingClientRect().width, H = d.getBoundingClientRect().height;
        var cs = getComputedStyle(node);
        return {
            left:   +(parseFloat(cs.left)   / W * 100).toFixed(2),
            top:    +(parseFloat(cs.top)    / H * 100).toFixed(2),
            width:  +(parseFloat(cs.width)  / W * 100).toFixed(2),
            height: +(parseFloat(cs.height) / H * 100).toFixed(2),
            rot:    matrixAngle(cs.transform)
        };
    }

    // 从 transform 矩阵取回旋转角（原 CSS 里回形针/门票本来就带 rotate）
    function matrixAngle(tf) {
        if (!tf || tf === 'none') return 0;
        var m = tf.match(/matrix\(([^)]+)\)/); if (!m) return 0;
        var p = m[1].split(',').map(parseFloat);
        return +(Math.atan2(p[1], p[0]) * 180 / Math.PI).toFixed(1);
    }

    function apply(sel) {
        var cfg = cfgOf(sel), node = cfg && el(cfg); if (!node) return;
        var s = state[sel]; if (!s) return;
        node.style.left = s.left + '%';
        node.style.top = s.top + '%';
        node.style.width = s.width + '%';
        if (cfg.h) node.style.height = s.height + '%';
        node.style.transformOrigin = 'center';
        node.style.transform = 'rotate(' + s.rot + 'deg)';
    }

    function applyAll() { for (var k in state) if (k !== '__card' && k !== '__vars') apply(k); applyCard(); applyVars(); }

    function cardVars() {
        if (!state.__card) {
            state.__card = {};
            for (var k in CARD_VARS) state.__card[k] = CARD_VARS[k][2];
        }
        return state.__card;
    }

    function varStore() { if (!state.__vars) state.__vars = {}; return state.__vars; }

    function applyVars() {
        var d = desk(); if (!d) return;
        var v = varStore();
        for (var k in v) d.style.setProperty(k, v[k] + (k === TILT.prop ? 'deg' : 'cqw'));
    }

    function applyCard() {
        var d = desk(), c = cardVars(); if (!d) return;
        for (var k in CARD_VARS) d.style.setProperty(CARD_VARS[k][0], c[k] + CARD_VARS[k][1]);
    }

    function clearOne(sel) {
        if (sel === '__card') { delete state.__card; return; }
        if (sel === '__vars') { delete state.__vars; return; }
        var vcfg = cfgOf(sel);
        if (vcfg && vcfg.vars) {
            var d0 = desk();
            vcfg.vars.forEach(function (pr) { d0.style.removeProperty(pr); if (state.__vars) delete state.__vars[pr]; });
            save(); return;
        }
        var cfg = cfgOf(sel), node = cfg && el(cfg);
        if (node) node.style.cssText = node.style.cssText
            .replace(/(left|top|width|height|transform|transform-origin)\s*:[^;]*;?/g, '');
        delete state[sel]; save();
    }

    // 首次接管：把 CSS 里的几何抄进 state。原 CSS 的 transform-origin 可能是远点，
    // 换成 center 会让元素跳位——这里量前后视觉中心差，补进 left/top。
    function takeOver(cfg) {
        var node = el(cfg); if (!node) return null;
        if (state[cfg.sel]) return state[cfg.sel];
        var before = node.getBoundingClientRect();
        var m = measure(node); state[cfg.sel] = m;
        apply(cfg.sel);
        var after = node.getBoundingClientRect();
        var d = desk().getBoundingClientRect();
        m.left = +(m.left + (before.left + before.width / 2 - after.left - after.width / 2) / d.width * 100).toFixed(2);
        m.top = +(m.top + (before.top + before.height / 2 - after.top - after.height / 2) / d.height * 100).toFixed(2);
        apply(cfg.sel); save();
        return m;
    }

    function select(cfg) {
        cur = cfg;
        document.querySelectorAll('.uit-mark').forEach(function (n) { n.classList.remove('uit-mark'); });
        var node = el(cfg);
        ui.miss.style.display = node ? 'none' : '';
        if (!node) { ui.body.style.display = 'none'; return; }
        ui.body.style.display = '';
        node.classList.add('uit-mark');
        ui.pick.value = cfg.sel;
        var isVar = !!cfg.vars;
        ui.scaleRow.style.display = isVar ? 'none' : '';
        ui.rotRow.style.display = (isVar && cfg.sel !== TILT.sel) ? 'none' : '';
        if (isVar) {
            var v = varStore();
            ui.x.min = ui.y.min = -30; ui.x.max = ui.y.max = 30; ui.x.step = ui.y.step = 0.2;
            ui.x.value = ui.xN.value = (v[cfg.vars[0]] || 0);
            ui.y.value = ui.yN.value = (v[cfg.vars[1]] || 0);
            ui.w.textContent = '';
            ui.out.value = cssText();
        } else {
            ui.x.min = -60; ui.x.max = 160; ui.y.min = -20; ui.y.max = 110;
            ui.x.step = ui.y.step = 0.1;
            takeOver(cfg);
            sync();
            if (cfg.sel === TILT.sel) {   // 报纸的角度在 ::before 上，量不到，从变量里取
                var t = varStore();
                if (t[TILT.prop] === undefined) t[TILT.prop] = TILT.def;
                ui.rot.value = ui.rotN.value = t[TILT.prop];
            }
        }
        ui.extra.style.display = cfg.sel === '.director-card' ? '' : 'none';
        if (cfg.sel === '.director-card') {
            var c = cardVars();
            for (var k in CARD_VARS) ui[k].value = ui[k + 'N'].value = c[k];
        }
    }

    // 缩放：以元素中心为锚点等比放大/缩小，中心不动
    function scaleBy(k) {
        var s = state[cur.sel], cfg = cur;
        var cx = s.left + s.width / 2, cy = s.top + s.height / 2;
        s.width = +(s.width * k).toFixed(2);
        s.height = +(s.height * k).toFixed(2);
        s.left = +(cx - s.width / 2).toFixed(2);
        s.top = +(cy - s.height / 2).toFixed(2);
        if (!cfg.h) {   // 高度由图片/aspect-ratio 决定，量回真实值以免中心算歪
            apply(cfg.sel);
            var m = measure(el(cfg)); if (m) s.height = m.height;
        }
        apply(cfg.sel); save(); sync();
    }

    function sync() {
        var s = state[cur.sel]; if (!s) return;
        ui.rot.value = ui.rotN.value = s.rot;
        ui.x.value = ui.xN.value = s.left;
        ui.y.value = ui.yN.value = s.top;
        ui.w.textContent = s.width.toFixed(2) + '%';
        ui.out.value = cssText();
    }

    function set(k, v) {
        if (cur.vars) {                       // 变量型：k 是 'left'/'top'，映射到 dx/dy
            var prop = cur.vars[k === 'left' ? 0 : 1];
            varStore()[prop] = +(+v).toFixed(2);
            applyVars(); save();
            ui[k === 'left' ? 'x' : 'y'].value = ui[k === 'left' ? 'xN' : 'yN'].value = v;
            ui.out.value = cssText();
            return;
        }
        if (k === 'rot' && cur.sel === TILT.sel) {   // 报纸：转纸面不转字
            varStore()[TILT.prop] = +(+v).toFixed(1);
            applyVars(); save();
            ui.rot.value = ui.rotN.value = v; ui.out.value = cssText();
            return;
        }
        var s = state[cur.sel]; if (!s) return;
        s[k] = +(+v).toFixed(2); apply(cur.sel); save(); sync();
    }

    function cssText() {
        var lines = [];
        for (var sel in state) {
            var cfg = cfgOf(sel), s = state[sel]; if (!cfg || cfg.vars) continue;
            var body = ['left: ' + s.left + '%', 'top: ' + s.top + '%', 'width: ' + s.width + '%'];
            if (cfg.h) body.push('height: ' + s.height + '%');
            if (+s.rot) body.push('transform-origin: center', 'transform: rotate(' + s.rot + 'deg)');
            lines.push('.desk ' + sel + ' { ' + body.join('; ') + '; }');
        }
        var v = state.__vars, vp = [];
        if (v) for (var vk in v) if (+v[vk]) vp.push(vk + ': ' + v[vk] + (vk === TILT.prop ? 'deg' : 'cqw'));
        if (vp.length) lines.push('.desk { ' + vp.join('; ') + '; }');
        var c = state.__card, parts = [];
        if (c) for (var k in CARD_VARS)
            if (+c[k] !== CARD_VARS[k][2]) parts.push(CARD_VARS[k][0] + ': ' + c[k] + CARD_VARS[k][1]);
        if (parts.length) lines.push('.director-card { ' + parts.join('; ') + '; }');
        return lines.join('\n') || '（还没有改动）';
    }

    function css() {
        var st = document.createElement('style');
        st.textContent =
        '#uit-fab{position:fixed;right:14px;bottom:14px;z-index:99999;width:40px;height:40px;border-radius:50%;' +
        'border:none;background:#1d1b19;color:#f2ebcf;font-size:18px;cursor:pointer;box-shadow:0 4px 14px rgba(0,0,0,.35)}' +
        '#uit-panel{position:fixed;right:14px;bottom:62px;z-index:99999;width:288px;max-height:78vh;overflow:auto;' +
        'background:#1d1b19;color:#f2ebcf;border-radius:8px;padding:12px 13px;font:12px/1.5 system-ui,sans-serif;' +
        'box-shadow:0 10px 34px rgba(0,0,0,.45);display:none}' +
        '#uit-panel.on{display:block}' +
        '#uit-panel h4{margin:0 0 9px;font-size:12px;letter-spacing:.08em;color:#d9cfae}' +
        '#uit-panel select,#uit-panel textarea{width:100%;box-sizing:border-box;background:#2b2825;color:#f2ebcf;' +
        'border:1px solid #4a453e;border-radius:4px;padding:5px 6px;font:inherit}' +
        '#uit-panel textarea{height:82px;font-family:ui-monospace,Consolas,monospace;font-size:10.5px;resize:vertical}' +
        '.uit-row{display:flex;align-items:center;gap:7px;margin:8px 0}' +
        '.uit-row label{flex:0 0 34px;color:#b9b1a3}' +
        '.uit-row input[type=range]{flex:1;min-width:0;accent-color:#C0201B}' +
        '.uit-row input[type=number]{flex:0 0 54px;background:#2b2825;color:#f2ebcf;border:1px solid #4a453e;' +
        'border-radius:4px;padding:3px 4px;font:inherit}' +
        '.uit-btns{display:flex;flex-wrap:wrap;gap:6px;margin-top:9px}' +
        '.uit-btns button{flex:1 1 auto;background:#2b2825;color:#f2ebcf;border:1px solid #4a453e;border-radius:4px;' +
        'padding:5px 7px;cursor:pointer;font:inherit}' +
        '.uit-btns button:hover{background:#3a3630}' +
        '.uit-mark{outline:1.5px dashed #38b6ff!important;outline-offset:1px}' +
        '#uit-miss{color:#e0a03c;margin:8px 0}' +
        '#uit-hint{color:#8d8578;margin-top:8px;font-size:10.5px;line-height:1.6}';
        document.head.appendChild(st);
    }

    function row(label, min, max, step, key) {
        return '<div class="uit-row"><label>' + label + '</label>' +
               '<input type="range" id="uit-' + key + '" min="' + min + '" max="' + max + '" step="' + step + '">' +
               '<input type="number" id="uit-' + key + 'n" step="' + step + '"></div>';
    }

    function build() {
        css();
        var fab = document.createElement('button');
        fab.id = 'uit-fab'; fab.type = 'button'; fab.textContent = '🔧'; fab.title = '版式微调器';
        document.body.appendChild(fab);

        panel = document.createElement('div');
        panel.id = 'uit-panel';
        panel.innerHTML =
            '<h4>版式微调器</h4>' +
            '<select id="uit-pick"></select>' +
            '<div id="uit-miss" style="display:none">该元素当前不在页面上（可能被注释掉了）。</div>' +
            '<div id="uit-body">' +
                '<div class="uit-row" id="uit-scalerow"><label>缩放</label>' +
                    '<button type="button" id="uit-sd" style="flex:1;background:#2b2825;color:#f2ebcf;border:1px solid #4a453e;border-radius:4px;cursor:pointer">−</button>' +
                    '<span id="uit-w" style="flex:0 0 62px;text-align:center"></span>' +
                    '<button type="button" id="uit-su" style="flex:1;background:#2b2825;color:#f2ebcf;border:1px solid #4a453e;border-radius:4px;cursor:pointer">＋</button>' +
                '</div>' +
                '<div id="uit-rotrow">' + row('旋转', -180, 180, 0.5, 'rot') + '</div>' +
                row('左右', -60, 160, 0.1, 'x') +
                row('上下', -20, 110, 0.1, 'y') +
                '<div id="uit-extra" style="display:none">' +
                    row('卡比例', 1.2, 2.4, 0.002, 'ar') +
                    row('字号', 0.7, 2.2, 0.01, 'ts') +
                    row('姓名号', 6, 18, 0.1, 'ns') +
                '</div>' +
                '<div class="uit-btns">' +
                    '<button type="button" id="uit-reset">重置本项</button>' +
                    '<button type="button" id="uit-resetall">全部重置</button>' +
                    '<button type="button" id="uit-copy">复制 CSS</button>' +
                '</div>' +
                '<textarea id="uit-out" readonly></textarea>' +
                '<div id="uit-hint">直接点页面上的物件也能选中。选中后方向键微调（按住 Shift 走大步）。<br>' +
                '改完点「复制 CSS」，把内容发给我，我写进 style.css。</div>' +
            '</div>';
        document.body.appendChild(panel);

        ui = {
            pick: document.getElementById('uit-pick'), miss: document.getElementById('uit-miss'),
            body: document.getElementById('uit-body'), extra: document.getElementById('uit-extra'),
            w: document.getElementById('uit-w'), out: document.getElementById('uit-out'),
            scaleRow: document.getElementById('uit-scalerow'), rotRow: document.getElementById('uit-rotrow'),
            rot: document.getElementById('uit-rot'), rotN: document.getElementById('uit-rotn'),
            x: document.getElementById('uit-x'), xN: document.getElementById('uit-xn'),
            y: document.getElementById('uit-y'), yN: document.getElementById('uit-yn'),
            ar: document.getElementById('uit-ar'), arN: document.getElementById('uit-arn'),
            ts: document.getElementById('uit-ts'), tsN: document.getElementById('uit-tsn'),
            ns: document.getElementById('uit-ns'), nsN: document.getElementById('uit-nsn')
        };
        TARGETS.forEach(function (t) {
            var o = document.createElement('option');
            o.value = t.sel; o.textContent = t.name + (el(t) ? '' : '（不在页面上）');
            ui.pick.appendChild(o);
        });

        fab.addEventListener('click', function () {
            panel.classList.toggle('on');
            if (panel.classList.contains('on') && !cur) select(TARGETS[2]); // 默认选战报
        });
        ui.pick.addEventListener('change', function () { select(cfgOf(this.value)); });
        document.getElementById('uit-su').addEventListener('click', function () { scaleBy(1.03); });
        document.getElementById('uit-sd').addEventListener('click', function () { scaleBy(1 / 1.03); });

        [['rot', 'rot'], ['x', 'left'], ['y', 'top']].forEach(function (p) {
            ui[p[0]].addEventListener('input', function () { set(p[1], this.value); });
            ui[p[0] + 'N'].addEventListener('input', function () { set(p[1], this.value); });
        });
        // 名片专属：胖瘦 / 内部字号倍率 / 竖排姓名字号（写在 .desk 上，靠继承生效）
        Object.keys(CARD_VARS).forEach(function (k) {
            [ui[k], ui[k + 'N']].forEach(function (inp) {
                inp.addEventListener('input', function () {
                    cardVars()[k] = +this.value;
                    applyCard(); save();
                    ui[k].value = ui[k + 'N'].value = this.value;
                    ui.out.value = cssText();
                });
            });
        });

        document.getElementById('uit-reset').addEventListener('click', function () {
            if (!cur) return; clearOne(cur.sel); select(cur);
        });
        document.getElementById('uit-resetall').addEventListener('click', function () {
            Object.keys(state).forEach(clearOne);
            var d = desk();
            for (var k in CARD_VARS) d.style.removeProperty(CARD_VARS[k][0]);
            if (state.__vars) for (var vk2 in state.__vars) d.style.removeProperty(vk2);
            delete state.__card; delete state.__vars; save();
            if (cur) select(cur);
        });
        document.getElementById('uit-copy').addEventListener('click', function () {
            ui.out.select(); try { document.execCommand('copy'); } catch (e) {}
            this.textContent = '已复制'; var b = this; setTimeout(function () { b.textContent = '复制 CSS'; }, 1200);
        });

        // 页面上直接点选（面板打开时才生效，避免干扰正常游玩）
        document.addEventListener('click', function (e) {
            if (!panel.classList.contains('on')) return;
            if (panel.contains(e.target) || e.target === fab) return;
            for (var i = 0; i < TARGETS.length; i++) {
                if (e.target.closest && e.target.closest(TARGETS[i].sel)) { select(TARGETS[i]); break; }
            }
        }, true);

        // 方向键微调
        document.addEventListener('keydown', function (e) {
            if (!panel.classList.contains('on') || !cur) return;
            if (!cur.vars && !state[cur.sel]) return;
            if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
            var d = e.shiftKey ? 1 : 0.2, s = state[cur.sel], hit = true;
            if (cur.vars) {
                var px = cur.vars[0], py = cur.vars[1], vv = varStore();
                if (e.key === 'ArrowLeft') vv[px] = (vv[px] || 0) - d;
                else if (e.key === 'ArrowRight') vv[px] = (vv[px] || 0) + d;
                else if (e.key === 'ArrowUp') vv[py] = (vv[py] || 0) - d;
                else if (e.key === 'ArrowDown') vv[py] = (vv[py] || 0) + d;
                else return;
                e.preventDefault(); applyVars(); save(); select(cur);
                return;
            }
            if (e.key === 'ArrowLeft') s.left -= d; else if (e.key === 'ArrowRight') s.left += d;
            else if (e.key === 'ArrowUp') s.top -= d; else if (e.key === 'ArrowDown') s.top += d;
            else hit = false;
            if (!hit) return;
            e.preventDefault();
            s.left = +s.left.toFixed(2); s.top = +s.top.toFixed(2);
            apply(cur.sel); save(); sync();
        });
    }

    function boot() {
        if (!desk()) return false;           // 旧界面没有 .desk，工具不出现
        build(); applyAll();
        return true;
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { boot(); });
    else boot();
})();
