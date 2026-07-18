// app.js – 12導程心電圖教學平台核心邏輯
// 全部使用安全 DOM 操作，不使用 innerHTML 插入外部資料

// ═══════════════════════════════════════════════
// 1. ECG 背景動態波形動畫
// ═══════════════════════════════════════════════
function initECGBackground() {
  const canvas = document.getElementById('ecg-bg-canvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');

  function resize() {
    canvas.width  = window.innerWidth;
    canvas.height = window.innerHeight;
  }
  resize();
  window.addEventListener('resize', resize);

  // P-QRS-T 波形定義（歸一化 0→1 時間軸，-1→1 振幅軸）
  const ecgWaveform = [
    [0.00, 0.00], [0.04, 0.00],
    [0.06, 0.15], [0.09, 0.00],  // P 波
    [0.12, 0.00], [0.14,-0.05],  // PR 段
    [0.15,-0.20],                 // Q 波
    [0.17, 1.00],                 // R 波（峰值）
    [0.19,-0.30],                 // S 波
    [0.20, 0.00], [0.28, 0.00],  // ST 段
    [0.30, 0.20], [0.40, 0.25], [0.50, 0.00], // T 波
    [0.60, 0.00], [1.00, 0.00],  // TP 段
  ];

  let offset = 0;
  const SPEED  = 0.4;  // px/frame
  const ROWS   = 3;    // 幾行重複
  const CYCLE  = 480;  // 像素/週期

  function drawWave(yBase, amplitude) {
    ctx.beginPath();
    ctx.strokeStyle = '#00FF88';
    ctx.lineWidth   = 1.5;

    for (let px = 0; px < canvas.width + CYCLE; px += 1) {
      const t    = ((px + offset) % CYCLE) / CYCLE;
      let amp    = 0;

      // 找對應波形插值
      for (let i = 0; i < ecgWaveform.length - 1; i++) {
        const [t0, a0] = ecgWaveform[i];
        const [t1, a1] = ecgWaveform[i + 1];
        if (t >= t0 && t <= t1) {
          const ratio = (t - t0) / (t1 - t0);
          amp = a0 + (a1 - a0) * ratio;
          break;
        }
      }

      const y = yBase - amp * amplitude;
      if (px === 0) ctx.moveTo(px, y);
      else          ctx.lineTo(px, y);
    }
    ctx.stroke();
  }

  function animate() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (let r = 0; r < ROWS; r++) {
      const yBase = (canvas.height / (ROWS + 1)) * (r + 1);
      drawWave(yBase, 60 - r * 10);
    }
    offset = (offset + SPEED) % CYCLE;
    requestAnimationFrame(animate);
  }
  animate();
}

// ═══════════════════════════════════════════════
// 2. Tab 導覽切換
// ═══════════════════════════════════════════════
function initTabs() {
  const tabBtns   = document.querySelectorAll('.tab-btn');
  const tabPanels = document.querySelectorAll('.tab-panel');

  tabBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.tab;

      tabBtns.forEach(b => {
        b.classList.remove('active');
        b.setAttribute('aria-selected', 'false');
      });
      tabPanels.forEach(p => p.classList.remove('active'));

      btn.classList.add('active');
      btn.setAttribute('aria-selected', 'true');
      document.getElementById(`panel-${target}`).classList.add('active');
      // 隱藏中的 canvas 無法取得正確寬度；面板顯示後重新量測，避免波形被壓縮。
      requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
    });
  });

  document.querySelectorAll('[data-open-tab]').forEach(card => {
    card.addEventListener('click', () => {
      const targetBtn = document.querySelector(`.tab-btn[data-tab="${card.dataset.openTab}"]`);
      if (!targetBtn) return;
      targetBtn.click();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  });
}

// ═══════════════════════════════════════════════
// 3. 基礎課程子 Tab
// ═══════════════════════════════════════════════
// ─── 共享心電圖波形數學生成器 ───────────────────
function gaussian(t, center, width) {
  const z = (t - center) / width;
  return Math.exp(-0.5 * z * z);
}

// 可重現的一維平滑雜訊：讓 AF 基線呈現不規則顫動，而非 AFL 的規則鋸齒波。
function hashNoise1D(i) {
  const n = Math.sin(i * 127.1 + 311.7) * 43758.5453123;
  return (n - Math.floor(n)) * 2 - 1;
}

function smoothNoise1D(x) {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  return hashNoise1D(i) * (1 - u) + hashNoise1D(i + 1) * u;
}

function smoothWindow(t, start, end, edge = 0.012) {
  const rise = 1 / (1 + Math.exp(-(t - start) / edge));
  const fall = 1 / (1 + Math.exp((t - end) / edge));
  return rise * fall;
}

function cyclicGaussian(t, center, width) {
  let d = Math.abs(t - center);
  d = Math.min(d, 1 - d);
  return Math.exp(-0.5 * (d / width) ** 2);
}

// 單導程 II 的教學示意：P 波、窄 QRS、等電位 ST 與直立 T 波。
function getNormalBeatShared(t) {
  return 0.13 * gaussian(t, 0.16, 0.035)
       - 0.10 * gaussian(t, 0.315, 0.010)
       + 1.00 * gaussian(t, 0.340, 0.012)
       - 0.24 * gaussian(t, 0.372, 0.014)
       + 0.25 * gaussian(t, 0.630, 0.080);
}

// ST 抬高示意：J 點後形成平台並平順銜接 T 波，不以圓弧取代 ST 段。
function getSTEMIBeatShared(t) {
  const baseWithoutT = 0.13 * gaussian(t, 0.16, 0.035)
                     - 0.10 * gaussian(t, 0.315, 0.010)
                     + 1.00 * gaussian(t, 0.340, 0.012)
                     - 0.20 * gaussian(t, 0.372, 0.014);
  const stPlateau = 0.25 * smoothWindow(t, 0.395, 0.585, 0.010);
  const broadT = 0.30 * gaussian(t, 0.650, 0.090);
  return baseWithoutT + stPlateau + broadT;
}

// 心室逸搏：寬 QRS 並帶次發性、方向相反的 T 波。
function getWideQRSShared(t) {
  return 0.78 * gaussian(t, 0.20, 0.085)
       + 0.18 * gaussian(t, 0.34, 0.055)
       - 0.48 * gaussian(t, 0.46, 0.080)
       - 0.18 * gaussian(t, 0.76, 0.130);
}

function getSinusBeatShared(x_abs, cyclePx, activePx, isStemi = false) {
  const x_mod = ((x_abs % cyclePx) + cyclePx) % cyclePx;
  if (x_mod < activePx) {
    return isStemi ? getSTEMIBeatShared(x_mod / activePx) : getNormalBeatShared(x_mod / activePx);
  }
  return 0;
}

function getSVTBeatShared(x_abs, cyclePx) {
  const t = ((x_abs % cyclePx) + cyclePx) % cyclePx / cyclePx;
  // 規則窄 QRS 心搏過速（以常見 AVNRT 外觀示意）。
  // QRS 約 70–90 ms；P 波多埋在 QRS，終末僅留小型逆行波，T 波因快速心率而靠近下一搏。
  return -0.10 * cyclicGaussian(t, 0.095, 0.018)
       + 1.00 * cyclicGaussian(t, 0.145, 0.026)
       - 0.28 * cyclicGaussian(t, 0.205, 0.025)
       - 0.055 * cyclicGaussian(t, 0.265, 0.020)
       + 0.17 * cyclicGaussian(t, 0.565, 0.105);
}

function getAFValueShared(x_abs, W) {
  const pxPerSec = W / 2.5;
  const baseRR = pxPerSec * 60 / 110;
  const rrPattern = [0.72, 1.28, 0.86, 1.17, 0.77, 1.34, 0.91, 1.11, 0.69, 1.24, 0.83, 1.08];
  const beats = [0];
  let period = 0;
  rrPattern.forEach(f => { period += baseRR * f; beats.push(period); });
  beats.pop();
  const phase = ((x_abs % period) + period) % period;
  let ventricular = 0;

  for (const beat of beats) {
    let d = phase - beat;
    if (d < -period / 2) d += period;
    if (d > period / 2) d -= period;
    if (d < -0.04 * pxPerSec || d > 0.46 * pxPerSec) continue;
    ventricular += -0.08 * gaussian(d, 0.010 * pxPerSec, 0.008 * pxPerSec)
                 + 0.92 * gaussian(d, 0.035 * pxPerSec, 0.010 * pxPerSec)
                 - 0.23 * gaussian(d, 0.065 * pxPerSec, 0.012 * pxPerSec)
                 + 0.18 * gaussian(d, 0.260 * pxPerSec, 0.070 * pxPerSec);
  }

  // 無一致 P 波；細小 f 波的頻率、相位與振幅均不固定，刻意避免 AFL 的規則鋸齒外觀。
  const fWave = 0.030 * smoothNoise1D(x_abs * 0.13)
              + 0.020 * smoothNoise1D(x_abs * 0.29 + 17.2)
              + 0.012 * Math.sin(x_abs * 0.43 + 0.7 * Math.sin(x_abs * 0.037));
  return ventricular + fWave;
}

function getVTValueShared(x_abs, cyclePx) {
  const t = ((x_abs % cyclePx) + cyclePx) % cyclePx / cyclePx;
  // 單形性 VT：固定形態的寬大畸形 QRS（教學示意約 160–200 ms），無正常 P-QRS-T 分界。
  return 1.08 * cyclicGaussian(t, 0.17, 0.092)
       - 0.92 * cyclicGaussian(t, 0.43, 0.105)
       + 0.28 * cyclicGaussian(t, 0.64, 0.078)
       - 0.16 * cyclicGaussian(t, 0.82, 0.115);
}

function getPSVTValueShared(x_abs, cyclePx) {
  const t = ((x_abs % cyclePx) + cyclePx) % cyclePx / cyclePx;
  // PSVT 發作期：極規則窄 QRS；常見 AVNRT 的 P 波埋在 QRS 或呈小型逆行波。
  return -0.10 * cyclicGaussian(t, 0.090, 0.018)
       + 1.00 * cyclicGaussian(t, 0.142, 0.026)
       - 0.27 * cyclicGaussian(t, 0.202, 0.025)
       - 0.065 * cyclicGaussian(t, 0.258, 0.021)
       + 0.16 * cyclicGaussian(t, 0.555, 0.100);
}

function getAFLValueShared(x_abs, W) {
  const atrialCycle = W * 60 / 300 / 2.5;
  const ventricularCycle = atrialCycle * 2; // 2:1 傳導，心室率約 150/min
  const fPhase = ((x_abs % atrialCycle) + atrialCycle) % atrialCycle / atrialCycle;
  const saw = 0.19 - 0.38 * fPhase + 0.14 * cyclicGaussian(fPhase, 0.96, 0.060);
  const vPhase = ((x_abs % ventricularCycle) + ventricularCycle) % ventricularCycle / ventricularCycle;
  const qrs = -0.08 * cyclicGaussian(vPhase, 0.080, 0.018)
            + 0.90 * cyclicGaussian(vPhase, 0.130, 0.025)
            - 0.22 * cyclicGaussian(vPhase, 0.190, 0.024)
            + 0.14 * cyclicGaussian(vPhase, 0.500, 0.090);
  return saw + qrs;
}

function getTdPValueShared(x_abs, W) {
  // TdP：快速多形性寬波群；振幅與極性週期性增減，形成反覆紡錘／扭轉外觀。
  const fastPeriod = W * 60 / 250 / 2.5;
  const fast = x_abs * 2 * Math.PI / fastPeriod;
  const slow = x_abs * 2 * Math.PI / (W * 0.62);
  const spindle = Math.sin(slow);
  const carrier = 0.78 * Math.sin(fast)
                + 0.24 * Math.sin(2 * fast + 0.65)
                + 0.10 * Math.sin(3 * fast + 1.3);
  return 0.96 * spindle * carrier
       + 0.055 * Math.sin(fast * 0.73 + slow * 0.35);
}

function getAVBlockValueShared(x_abs, pCycle, type) {
  const groupSize = type === 'avb1' ? 1 : (type === 'avb2m1' ? 4 : 3);
  const group = pCycle * groupSize;
  const x = ((x_abs % group) + group) % group;
  let value = 0;

  for (let i = 0; i < groupSize; i++) {
    const pAt = i * pCycle + pCycle * 0.12;
    const pT = (x - pAt) / pCycle;
    value += 0.13 * gaussian(pT, 0, 0.035);

    let conducted = true;
    let delay = 0.32; // 一度 AVB：固定延長 PR
    if (type === 'avb2m1') {
      conducted = i < 3;
      delay = [0.22, 0.31, 0.40, 0][i];
    } else if (type === 'avb2m2') {
      conducted = i < 2;
      delay = 0.22;
    }
    if (!conducted) continue;

    const qAt = pAt + delay * pCycle;
    const qt = (x - qAt) / pCycle;
    value += -0.09 * gaussian(qt, 0.00, 0.010)
           + 0.92 * gaussian(qt, 0.035, 0.012)
           - 0.21 * gaussian(qt, 0.070, 0.014)
           + 0.22 * gaussian(qt, 0.34, 0.075);
  }
  return value;
}

function getVFValueShared(x_abs) {
  // VF：無可辨識 P-QRS-T、週期或固定形態；頻率、振幅與相位持續不規則變化。
  const t = x_abs * 0.095;
  const warped = t + 0.42 * Math.sin(t * 0.117) + 0.18 * Math.sin(t * 0.043 + 1.7);
  const envelope = 0.28 + 0.17 * (0.5 + 0.5 * Math.sin(t * 0.071 + 0.8))
                       + 0.12 * (0.5 + 0.5 * Math.sin(t * 0.031 + 2.2));
  return envelope * (0.48 * Math.sin(warped)
       + 0.31 * Math.sin(warped * 1.67 + 0.9)
       + 0.23 * Math.sin(warped * 2.53 + 2.1)
       + 0.16 * Math.sin(warped * 3.41 + 0.2));
}

function getAVB3ValueShared(x_abs, pCycle, qCycle, W) {
  const pPhase = ((x_abs % pCycle) + pCycle) % pCycle / pCycle;
  const qPhase = ((x_abs % qCycle) + qCycle) % qCycle / qCycle;
  const pVal = 0.14 * cyclicGaussian(pPhase, 0.18, 0.025);
  const qrsVal = 0.90 * cyclicGaussian(qPhase, 0.15, 0.025)
               - 0.62 * cyclicGaussian(qPhase, 0.225, 0.030)
               - 0.20 * cyclicGaussian(qPhase, 0.48, 0.065);
  return pVal + qrsVal;
}

function drawECGGridShared(ctx, W, H) {
  ctx.save();
  ctx.strokeStyle = 'rgba(0, 255, 136, 0.05)';
  ctx.lineWidth   = 0.5;
  
  // 細網格
  for (let x = 0; x < W; x += 5) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
  }
  for (let y = 0; y < H; y += 5) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
  }
  
  // 粗網格
  ctx.strokeStyle = 'rgba(0, 255, 136, 0.15)';
  ctx.lineWidth   = 1.0;
  for (let x = 0; x < W; x += 25) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
  }
  for (let y = 0; y < H; y += 25) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
  }
  ctx.restore();
}

function initBasicsTabs() {
  const btns = document.querySelectorAll('.basics-tab-btn');
  const canvas = document.getElementById('basics-ecg-canvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');

  const rateDisplay = document.getElementById('basics-monitor-rate');
  const labelDisplay = document.getElementById('basics-monitor-label');
  const titleDisplay = document.getElementById('basics-info-title');
  const listDisplay = document.getElementById('basics-info-list');
  const actionDisplay = document.getElementById('basics-info-action');

  let currentRhythm = 'nsr';
  let offset = 0;
  let animId = null;

  function resizeCanvas() {
    const wrap = canvas.parentElement;
    canvas.width  = wrap.clientWidth || 360;
    canvas.height = 220;
  }
  resizeCanvas();
  window.addEventListener('resize', resizeCanvas);

  function updateInfo(rhythmKey) {
    const def = RHYTHM_DEFS[rhythmKey];
    if (!def) return;

    // 更新監視器文字
    if (rateDisplay) {
      rateDisplay.textContent = rhythmKey === 'pea'
        ? '⚠️ 波形不等於脈搏'
        : (rhythmKey === 'vf' ? '❤️ 無有效脈搏' : `❤️ ${def.rate} bpm`);
      rateDisplay.style.color = def.color;
      rateDisplay.style.textShadow = `0 0 8px ${def.color}`;
    }
    if (labelDisplay) {
      labelDisplay.textContent = def.name;
    }

    // 更新右側說明卡片
    if (titleDisplay) {
      titleDisplay.textContent = def.info.title;
    }

    if (listDisplay) {
      listDisplay.innerHTML = '';
      def.info.criteria.forEach(crit => {
        const li = document.createElement('li');
        
        const spanIcon = document.createElement('span');
        spanIcon.className = 'ci';
        spanIcon.textContent = '▶';
        spanIcon.style.marginRight = '0.4rem';
        spanIcon.style.color = def.color;
        
        const spanText = document.createElement('span');
        spanText.textContent = crit;
        
        li.appendChild(spanIcon);
        li.appendChild(spanText);
        listDisplay.appendChild(li);
      });
    }

    if (actionDisplay) {
      actionDisplay.innerHTML = def.info.action.replace(/\n/g, '<br>');
    }
  }

  function draw() {
    const W = canvas.width, H = canvas.height;
    const amp = H * 0.38;
    const yBase = H * 0.55;
    const def = RHYTHM_DEFS[currentRhythm];
    if (!def) return;

    ctx.clearRect(0, 0, W, H);
    drawECGGridShared(ctx, W, H);

    ctx.beginPath();
    ctx.strokeStyle = def.color;
    ctx.lineWidth   = 2.2;
    ctx.shadowColor = def.color;
    ctx.shadowBlur  = 6;

    // 計算週期
    const nsrCycle  = Math.round(W * 60 / 75 / 2.5);
    const stemiCycle = Math.round(W * 60 / 85 / 2.5);
    const svtCycle  = Math.round(W * 60 / 170 / 2.5);
    const psvtCycle = Math.round(W * 60 / 180 / 2.5);
    const sbCycle   = Math.round(W * 60 / 40 / 2.5);
    const peaCycle  = Math.round(W * 60 / 55 / 2.5);
    const vtCycle   = Math.round(W * 60 / 160 / 2.5);
    const pCycle    = Math.round(W * 60 / 75 / 2.5);
    const avb1Cycle = Math.round(W * 60 / 70 / 2.5);
    const wenckCycle = Math.round(W * 60 / 90 / 2.5);
    const mobitz2Cycle = Math.round(W * 60 / 75 / 2.5);
    const qCycle    = Math.round(W * 60 / 35 / 2.5);
    const activePx  = Math.round(W * 60 / 75 / 2.5);

    for (let px = 0; px < W; px++) {
      const x_abs = px + offset;
      let a = 0;

      if (currentRhythm === 'nsr') {
        a = getSinusBeatShared(x_abs, nsrCycle, activePx);
      } else if (currentRhythm === 'stemi') {
        // STEMI 的 P-QRS-ST-T 必須在本身的 R-R 週期內完整結束，避免 T 波被下一搏截斷。
        a = getSinusBeatShared(x_abs, stemiCycle, stemiCycle, true);
      } else if (currentRhythm === 'svt') {
        a = getSVTBeatShared(x_abs, svtCycle);
      } else if (currentRhythm === 'psvt') {
        a = getPSVTValueShared(x_abs, psvtCycle);
      } else if (currentRhythm === 'af') {
        a = getAFValueShared(x_abs, W);
      } else if (currentRhythm === 'afl') {
        a = getAFLValueShared(x_abs, W);
      } else if (currentRhythm === 'vt') {
        a = getVTValueShared(x_abs, vtCycle);
      } else if (currentRhythm === 'tdp') {
        a = getTdPValueShared(x_abs, W);
      } else if (currentRhythm === 'vf') {
        a = getVFValueShared(x_abs);
      } else if (currentRhythm === 'sb') {
        a = getSinusBeatShared(x_abs, sbCycle, activePx);
      } else if (currentRhythm === 'avb3') {
        a = getAVB3ValueShared(x_abs, pCycle, qCycle, W);
      } else if (['avb1','avb2m1','avb2m2'].includes(currentRhythm)) {
        const blockCycle = currentRhythm === 'avb1' ? avb1Cycle : (currentRhythm === 'avb2m1' ? wenckCycle : mobitz2Cycle);
        a = getAVBlockValueShared(x_abs, blockCycle, currentRhythm);
      } else if (currentRhythm === 'pea') {
        a = getSinusBeatShared(x_abs, peaCycle, activePx);
      }

      const py = yBase - a * amp;
      if (px === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();

    // 所有心律維持相同走紙速度；心率由 QRS 間距表現，不以動畫加速模擬。
    offset += 2;

    animId = requestAnimationFrame(draw);
  }

  btns.forEach(btn => {
    btn.addEventListener('click', () => {
      btns.forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      
      const rhythmKey = btn.dataset.basics;
      currentRhythm = rhythmKey;
      updateInfo(rhythmKey);
    });
  });

  updateInfo('nsr');
  draw();
}

// ═══════════════════════════════════════════════
// 4. 12導程黏貼練習
// ═══════════════════════════════════════════════
// 正確電極位置（以圖片寬/高百分比表示，以 CPR 安妮正面圖為基準）
// 病人右側在螢幕左邊，病人左側在螢幕右邊
const CORRECT_POSITIONS = {
  RA: { x: 0.30, y: 0.45 },  // 右鎖骨下方 (螢幕左)
  LA: { x: 0.70, y: 0.45 },  // 左鎖骨下方 (螢幕右)
  RL: { x: 0.32, y: 0.85 },  // 右下腹 (螢幕左)
  LL: { x: 0.68, y: 0.85 },  // 左下腹 (螢幕右)
  V1: { x: 0.44, y: 0.62 },  // 胸骨右緣第4肋 (螢幕左)
  V2: { x: 0.56, y: 0.62 },  // 胸骨左緣第4肋 (螢幕右)
  V3: { x: 0.59, y: 0.67 },  // V2–V4 中點 (螢幕右)
  V4: { x: 0.63, y: 0.72 },  // 左鎖骨中線第5肋 (螢幕右)
  V5: { x: 0.69, y: 0.72 },  // 前腋線，與 V4 同水平 (螢幕右)
  V6: { x: 0.72, y: 0.72 },  // 腋中線，與 V4 同水平 (螢幕右)
};

const LEAD_CHALLENGE_SUBJECTS = {
  annie: { name:'基礎模式｜CPR 安妮', src:'ＣＰＲ安尼.png', tip:'10 電極軀幹示範；四肢電極採軀幹式位置時，臨床紀錄須註明 modified placement。', positions:CORRECT_POSITIONS, leads:['RA','LA','RL','LL','V1','V2','V3','V4','V5','V6'] },
  'limb-standard': { name:'標準｜RA・LA・RL・LL 肢端定位', src:'assets/lead-challenge/standard-limb-placement.svg', tip:'置於四肢且左右對稱；同一肢體可在肩／髖遠端範圍放置，不要把標準位置放在胸腹部。', positions:{RA:{x:.17,y:.55},LA:{x:.83,y:.55},RL:{x:.43,y:.91},LL:{x:.57,y:.91}}, leads:['RA','LA','RL','LL'], standardLimb:true },
  'fit-man': { name:'01｜成年精壯男性', src:'assets/lead-challenge/01-fit-man-v2.jpg', tip:'先找胸骨角；V1 在患者右側胸骨緣，V6 位於患者左側腋中線胸壁。', positions:makeLeadPositions(.28,.74,.36,.67,.445,.495,.53,.585,.655,.705,.48,.53), leads:['V1','V2','V3','V4','V5','V6'] },
  'obese-older-man': { name:'02｜老年肥胖男性', src:'assets/lead-challenge/02-obese-older-man-v2.jpg', tip:'以觸診確認肋間；V4–V6 水平延伸至左腋中線胸壁。', positions:makeLeadPositions(.27,.75,.35,.67,.40,.45,.51,.57,.65,.72,.38,.44), leads:['V1','V2','V3','V4','V5','V6'] },
  'frail-older-man': { name:'03｜老年瘦弱男性', src:'assets/lead-challenge/03-frail-older-man-v2.jpg', tip:'骨性標誌較清楚；V6 停在左側胸壁外緣，不跨到上臂。', positions:makeLeadPositions(.29,.75,.37,.68,.46,.51,.55,.59,.66,.70,.62,.69), leads:['V1','V2','V3','V4','V5','V6'] },
  'hairy-man': { name:'04｜中年多毛男性', src:'assets/lead-challenge/04-hairy-man-v2.jpg', tip:'必要時局部修剪胸毛；V1、V2 靠胸骨緣，V6 在左腋中線胸壁。', positions:makeLeadPositions(.28,.74,.36,.68,.445,.495,.54,.59,.66,.70,.59,.66), leads:['V1','V2','V3','V4','V5','V6'] },
  'black-man': { name:'05｜黑人男性', src:'assets/lead-challenge/05-black-man-v2.jpg', tip:'膚色不改變解剖定位；依胸骨角、肋間與腋線放置。', positions:makeLeadPositions(.28,.75,.36,.68,.46,.51,.55,.59,.64,.70,.54,.62), leads:['V1','V2','V3','V4','V5','V6'] },
  'white-man': { name:'06｜白人男性', src:'assets/lead-challenge/06-white-man-v2.jpg', tip:'V1 在患者右側胸骨緣；V5 在左前腋線、V6 在左腋中線胸壁，三者與 V4 同高。', positions:makeLeadPositions(.28,.74,.36,.68,.44,.49,.53,.57,.64,.70,.57,.65), leads:['V1','V2','V3','V4','V5','V6'] },
  'obese-woman': { name:'07｜中年肥胖女性', src:'assets/lead-challenge/07-middle-aged-obese-woman.jpg', tip:'實務上取得同意後，V3–V6 應貼胸壁；V6 位於患者左腋中線胸壁，不可落在上臂。', positions:makeLeadPositions(.27,.73,.29,.71,.465,.535,.575,.62,.68,.72,.57,.66), leads:['V1','V2','V3','V4','V5','V6'] },
  'frail-woman': { name:'08｜老年瘦弱女性', src:'assets/lead-challenge/08-elderly-frail-woman.jpg', tip:'骨性標誌較明顯；V6 應位於患者左側腋中線胸壁，不可落在上臂。', positions:makeLeadPositions(.30,.70,.31,.69,.465,.535,.575,.62,.68,.73,.58,.66), leads:['V1','V2','V3','V4','V5','V6'] }
};

function makeLeadPositions(ra,la,rl,ll,v1,v2,v3,v4,v5,v6,upperY,chestY) {
  return { RA:{x:ra,y:.31}, LA:{x:la,y:.31}, RL:{x:rl,y:.82}, LL:{x:ll,y:.82},
    V1:{x:v1,y:upperY}, V2:{x:v2,y:upperY}, V3:{x:v3,y:(upperY+chestY)/2},
    V4:{x:v4,y:chestY}, V5:{x:v5,y:chestY}, V6:{x:v6,y:chestY} };
}

// 初始散佈位置（將導極按螢幕左右側排列，方便拖曳不交錯）
const INIT_POSITIONS = {
  RA: { x: 0.15, y: 0.10 }, LA: { x: 0.85, y: 0.10 },
  RL: { x: 0.15, y: 0.85 }, LL: { x: 0.85, y: 0.85 },
  V1: { x: 0.15, y: 0.30 }, V2: { x: 0.85, y: 0.30 },
  V3: { x: 0.85, y: 0.40 }, V4: { x: 0.85, y: 0.50 },
  V5: { x: 0.85, y: 0.60 }, V6: { x: 0.85, y: 0.70 },
};

const LIMB_LEADS  = ['RA','LA','RL','LL'];
const CHEST_LEADS = ['V1','V2','V3','V4','V5','V6'];
let showingAnswer = false;
let placedPositions = {};

function initLeadPractice() {
  const zone      = document.getElementById('lead-drop-zone');
  const checkBtn  = document.getElementById('check-lead-btn');
  const resetBtn  = document.getElementById('reset-lead-btn');
  const feedback  = document.getElementById('lead-feedback');
  const subjectSelect = document.getElementById('challenge-subject-select');
  const nextBtn = document.getElementById('next-subject-btn');
  const torsoImg = document.getElementById('torso-img');
  const subjectName = document.getElementById('challenge-subject-name');
  const subjectTip = document.getElementById('challenge-subject-tip');
  const subjectScope = document.getElementById('challenge-scope');
  const subjectProgress = document.getElementById('challenge-progress');
  let currentSubjectKey = 'annie';

  if (!zone) return;

  // 建立拖曳電極標籤
  function createDots() {
    zone.querySelectorAll('.ghost-dot, .lead-guide-line').forEach(el => el.remove());
    zone.querySelectorAll('.lead-dot').forEach(el => el.remove());
    showingAnswer = false;
    checkBtn.textContent = '🔍 檢查黏貼位置';
    checkBtn.className = 'btn btn-primary';

    const allLeads = LEAD_CHALLENGE_SUBJECTS[currentSubjectKey].leads;
    allLeads.forEach(lead => {
      const dot = document.createElement('div');
      dot.className = `lead-dot ${LIMB_LEADS.includes(lead) ? 'limb' : 'chest'}`;
      dot.textContent = lead;
      dot.dataset.lead = lead;
      
      const pos = placedPositions[lead] || INIT_POSITIONS[lead];
      dot.style.left = `${pos.x * 100}%`;
      dot.style.top  = `${pos.y * 100}%`;
      dot.setAttribute('aria-label', `${lead} 電極，可拖曳`);
      
      let isDragging = false;
      
      dot.addEventListener('pointerdown', e => {
        if (showingAnswer) return;
        isDragging = true;
        dot.setPointerCapture(e.pointerId);
        dot.style.cursor = 'grabbing';
        e.preventDefault();
      });
      
      dot.addEventListener('pointermove', e => {
        if (!isDragging) return;
        const rect = zone.getBoundingClientRect();
        const x = (e.clientX - rect.left) / rect.width;
        const y = (e.clientY - rect.top)  / rect.height;
        const clampedX = Math.min(Math.max(x, 0.02), 0.98);
        const clampedY = Math.min(Math.max(y, 0.02), 0.98);
        
        dot.style.left = `${clampedX * 100}%`;
        dot.style.top  = `${clampedY * 100}%`;
        
        placedPositions[lead] = { x: clampedX, y: clampedY };
      });
      
      dot.addEventListener('pointerup', e => {
        if (!isDragging) return;
        isDragging = false;
        dot.releasePointerCapture(e.pointerId);
        dot.style.cursor = 'grab';
      });
      
      dot.addEventListener('pointercancel', e => {
        if (!isDragging) return;
        isDragging = false;
        dot.releasePointerCapture(e.pointerId);
        dot.style.cursor = 'grab';
      });

      zone.appendChild(dot);
    });
  }

  createDots();

  // 顯示/隱藏正確位置 與 驗證分數
  checkBtn.addEventListener('click', () => {
    showingAnswer = !showingAnswer;
    
    if (showingAnswer) {
      const dots = zone.querySelectorAll('.lead-dot');
      let correctCount = 0;
      const threshold = currentSubjectKey === 'annie' ? 0.06 : 0.045;

      // 清除之前的輔助引導元素
      zone.querySelectorAll('.ghost-dot, .lead-guide-line').forEach(el => el.remove());

      dots.forEach(dot => {
        const lead = dot.dataset.lead;
        const current = placedPositions[lead] || INIT_POSITIONS[lead];
        const correct = LEAD_CHALLENGE_SUBJECTS[currentSubjectKey].positions[lead];
        
        const dist = Math.sqrt(Math.pow(current.x - correct.x, 2) + Math.pow(current.y - correct.y, 2));

        if (dist <= threshold) {
          dot.className = 'lead-dot correct-pos';
          correctCount++;
        } else {
          dot.className = 'lead-dot wrong-pos';
          
          // 在正確目標位置上放一個引導點
          const ghost = document.createElement('div');
          ghost.className = 'ghost-dot';
          ghost.textContent = lead;
          ghost.style.left = `${correct.x * 100}%`;
          ghost.style.top  = `${correct.y * 100}%`;
          zone.appendChild(ghost);

          // 連接拖放點與目標點的引導線
          const line = document.createElement('div');
          line.className = 'lead-guide-line';
          
          const rect = zone.getBoundingClientRect();
          const p1 = { x: current.x * rect.width, y: current.y * rect.height };
          const p2 = { x: correct.x * rect.width, y: correct.y * rect.height };
          
          const dx = p2.x - p1.x;
          const dy = p2.y - p1.y;
          const length = Math.sqrt(dx*dx + dy*dy);
          const angle  = Math.atan2(dy, dx) * 180 / Math.PI;

          line.style.width = `${length}px`;
          line.style.left  = `${current.x * 100}%`;
          line.style.top   = `${current.y * 100}%`;
          line.style.transform = `rotate(${angle}deg)`;
          
          zone.appendChild(line);
        }
      });

      const accuracy = Math.round((correctCount / dots.length) * 100);
      checkBtn.textContent = '🔄 重新練習';
      checkBtn.className = 'btn btn-secondary';
      
      if (accuracy === 100) {
        feedback.textContent = `🎉 定位完成：${correctCount}/${dots.length} 正確。可進入下一位個案。`;
        feedback.style.color = 'var(--ecg-green)';
      } else {
        feedback.textContent = `📍 定位結果：${correctCount}/${dots.length}（${accuracy}%）。綠色虛線圓圈為答案位置，請先觀察解剖標誌再重新練習。`;
        feedback.style.color = 'var(--ecg-yellow)';
      }
      feedback.style.display = 'block';
    } else {
      createDots();
      feedback.style.display = 'none';
    }
  });

  resetBtn.addEventListener('click', () => {
    placedPositions = {};
    createDots();
    feedback.style.display = 'none';
  });

  function loadSubject(key) {
    const subject = LEAD_CHALLENGE_SUBJECTS[key] || LEAD_CHALLENGE_SUBJECTS.annie;
    currentSubjectKey = key in LEAD_CHALLENGE_SUBJECTS ? key : 'annie';
    torsoImg.src = subject.src;
    torsoImg.alt = `${subject.name}正面胸部貼片練習圖`;
    subjectName.textContent = subject.name;
    subjectTip.textContent = subject.tip;
    subjectScope.textContent = subject.standardLimb ? '4 電極｜標準肢端定位' : (currentSubjectKey === 'annie' ? '10 電極｜軀幹改良式' : 'V1–V6 精準挑戰');
    const challengeKeys = Object.keys(LEAD_CHALLENGE_SUBJECTS).filter(k => k !== 'annie');
    const challengeNumber = challengeKeys.indexOf(currentSubjectKey) + 1;
    subjectProgress.textContent = currentSubjectKey === 'annie' ? '基礎練習' : (subject.standardLimb ? '肢端專項' : `關卡 ${challengeNumber - 1} / ${challengeKeys.length - 1}`);
    placedPositions = {};
    createDots();
    feedback.style.display = 'none';
  }

  subjectSelect?.addEventListener('change', () => loadSubject(subjectSelect.value));
  nextBtn?.addEventListener('click', () => {
    const keys = Object.keys(LEAD_CHALLENGE_SUBJECTS).filter(k => k !== 'annie');
    const currentIndex = keys.indexOf(currentSubjectKey);
    const nextKey = keys[(currentIndex + 1 + keys.length) % keys.length];
    subjectSelect.value = nextKey;
    loadSubject(nextKey);
  });
}

// ═══════════════════════════════════════════════
// 5. 教學實拍照片畫廊
// ═══════════════════════════════════════════════
function initPhotoGallery() {
  const gallery  = document.getElementById('photo-gallery');
  const lightbox = document.getElementById('lightbox');
  const lbImg    = document.getElementById('lightbox-img');
  const lbClose  = document.getElementById('lightbox-close');
  const loadMoreBtn = document.getElementById('load-more-photos-btn');
  const loadMoreWrap = document.getElementById('gallery-load-more-wrap');
  const practiceSelection = document.getElementById('gallery-practice-selection');
  const practicePlaceholder = document.getElementById('gallery-practice-placeholder');
  const practiceCaption = document.getElementById('gallery-practice-caption');
  const selectedCases = new Map();

  if (!gallery) return;

  // 預設加載有代表性的 12 張
  const initialPhotos = [7, 8, 9, 10, 11, 12, 13, 14, 15, 17, 18, 19];
  // 個人姓名與電話名牌不納入學員教材畫廊
  const excludedPhotos = [1, 2];
  
  // 其餘可公開展示的圖片編號
  const remainingPhotos = [];
  for (let i = 1; i <= 52; i++) {
    if (!initialPhotos.includes(i) && !excludedPhotos.includes(i)) {
      remainingPhotos.push(i);
    }
  }

  function addPhotoToGallery(n) {
    const num  = String(n).padStart(2, '0');
    const src  = `12導程貼圖照片/LINE_ALBUM_救護平板EKG傳輸照片_260612_${n}.jpg`;
    const img  = document.createElement('img');
    img.className   = 'gallery-photo';
    img.src         = src;
    img.alt         = `12導程教學示範圖 ${num}`;
    img.loading     = 'lazy';
    img.addEventListener('click', () => {
      if (selectedCases.has(n)) {
        selectedCases.delete(n);
        img.classList.remove('selected');
      } else {
        selectedCases.set(n, { src, num });
        img.classList.add('selected');
      }
      renderSelectedCases();
    });
    gallery.appendChild(img);
  }

  function renderSelectedCases() {
    practiceSelection.textContent = '';
    selectedCases.forEach(({ src, num }) => {
      const caseButton = document.createElement('button');
      caseButton.type = 'button';
      caseButton.className = 'selected-case-card';
      caseButton.setAttribute('aria-label', `放大案例圖卡 ${num}`);

      const caseImg = document.createElement('img');
      caseImg.src = src;
      caseImg.alt = `12導程案例圖卡 ${num}`;

      const caseLabel = document.createElement('span');
      caseLabel.textContent = `CASE ${num}`;

      caseButton.append(caseImg, caseLabel);
      caseButton.addEventListener('click', () => {
        lbImg.src = src;
        lbImg.alt = `${caseImg.alt}（放大）`;
        lightbox.classList.add('open');
      });
      practiceSelection.appendChild(caseButton);
    });

    const count = selectedCases.size;
    practicePlaceholder.style.display = count ? 'none' : 'flex';
    practiceSelection.style.display = count ? 'grid' : 'none';
    practiceCaption.textContent = `已選擇 ${count} 張案例`;
  }

  // 載入預設圖片
  initialPhotos.forEach(addPhotoToGallery);

  // 載入更多事件
  if (loadMoreBtn) {
    loadMoreBtn.addEventListener('click', () => {
      remainingPhotos.forEach(addPhotoToGallery);
      if (loadMoreWrap) {
        loadMoreWrap.style.display = 'none'; // 載入完畢，隱藏按鈕
      }
    });
  }

  // 關閉燈箱
  function closeLightbox() {
    lightbox.classList.remove('open');
    lbImg.src = '';
  }
  lbClose.addEventListener('click', closeLightbox);
  lightbox.addEventListener('click', e => { if (e.target === lightbox) closeLightbox(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeLightbox(); });
}

// ═══════════════════════════════════════════════
// 6. 判讀測驗（10 題）
// ═══════════════════════════════════════════════
const QUIZ_DATA = [
  {
    q: '下列哪一項最能代表「STEMI」的典型心電圖表現？',
    choices: ['ST 段抬高 ≥ 2mm 出現在 V2–V4', 'T 波倒置出現在 aVR', 'PR 段延長 > 0.20 秒', 'QRS 波寬度 > 0.12 秒'],
    a: 0,
    expl: 'V2–V4 相鄰導程的 ST 段抬高支持前壁 STEMI；V2–V3 的 J 點門檻須依性別與年齡判定，不能一律套用 2 mm。病變血管常為 LAD，但仍須由完整心電圖與臨床資料確認。',
  },
  {
    q: '心室頻脈（VT）在心電圖上最常見的特徵是？',
    choices: ['QRS 寬 ≥ 0.12 秒、心率 > 100 bpm', '窄 QRS、規則節律、心率 150 bpm', 'PR 間期 > 0.20 秒', '多形性 P 波'],
    a: 0,
    expl: 'VT 源自心室，電氣傳導走旁路，因此 QRS 寬而怪異（≥ 0.12 秒），心率通常超過 100 bpm（多為 150–200 bpm）。',
  },
  {
    q: '正常竇性心律（Normal Sinus Rhythm）的 PR 間期範圍為？',
    choices: ['0.12–0.20 秒', '0.06–0.10 秒', '0.20–0.28 秒', '< 0.10 秒'],
    a: 0,
    expl: 'PR 間期代表電氣從竇房結傳至心室的時間。正常範圍為 0.12–0.20 秒（心電圖紙上為 3–5 小格）。',
  },
  {
    q: '心電圖顯示 II、III、aVF 導程 ST 段抬高，最可能為哪個部位的心肌梗塞？',
    choices: ['下壁心肌梗塞（右冠狀動脈供應區）', '前壁心肌梗塞（LAD 供應區）', '側壁心肌梗塞（LCx 供應區）', '後壁心肌梗塞'],
    a: 0,
    expl: 'II、III、aVF 是觀察心臟下壁的導程，ST 抬高代表下壁 STEMI，通常由右冠狀動脈（RCA）阻塞引起。',
  },
  {
    q: '心室顫動（VF）在心電圖上的外觀最像什麼？',
    choices: ['完全不規則的混亂波形，無法辨識 QRS', '規則且迅速的寬 QRS 波', '細小且規律的鋸齒波', 'P 波消失但 QRS 規則'],
    a: 0,
    expl: 'VF 是最致命的心律不整，心電圖表現為雜亂無章的高低頻波形，完全無法辨識 P 波、QRS 或 T 波，需立即去顫。',
  },
  {
    q: '心房顫動（Atrial Fibrillation, AF）的典型特徵為？',
    choices: ['R-R 間距完全不規則，且沒有一致 P 波', '規則鋸齒狀 F 波，常見 2:1 傳導', '規則寬 QRS 心搏過速', 'PR 間期逐漸延長直到 QRS 脫落'],
    a: 0,
    expl: 'AF 的重點是 R-R 完全不規則且沒有一致 P 波；AFL 則常有規則鋸齒狀 F 波，兩者不可混用縮寫。',
  },
  {
    q: '一度房室傳導阻滯（1st degree AV block）定義為？',
    choices: ['PR 間期固定延長 > 0.20 秒', 'PR 間期逐漸延長直到 QRS 脫落', '部分 P 波後沒有 QRS', 'P 波與 QRS 完全無關'],
    a: 0,
    expl: '一度 AV block 的 PR 間期固定（每次都一樣），但延長超過 0.20 秒（5 小格），代表房室結傳導速度減慢。通常屬良性，本身不需特殊處置。',
  },
  {
    q: '胸前電極 V1 的正確黏貼位置是？',
    choices: ['胸骨右緣第 4 肋間', '胸骨左緣第 4 肋間', '左鎖骨中線第 5 肋間', '左前腋線，與 V4 同水平'],
    a: 0,
    expl: 'V1 位於胸骨右緣第 4 肋間，V2 在胸骨左緣第 4 肋間。V1 和 V2 對稱排列，是胸前導程的定位錨點，位置錯誤會嚴重影響判讀品質。',
  },
  {
    q: '有脈搏的心室頻脈，院前最重要的第一個處置判斷是？',
    choices: ['評估血流動力學穩定性；若不穩定，施予同步整流', '立即非同步去顫', '給予 Atropine 1 mg 靜脈注射', '立即進行胸外按壓'],
    a: 0,
    expl: '先確認脈搏並評估低血壓、急性意識改變、休克徵象、缺血性胸部不適或急性心衰竭。若不穩定，立即同步整流；初始能量依節律、設備建議與在地流程設定。穩定寬 QRS 心搏過速應取得專家協助並依流程考慮抗心律不整藥。',
  },
  {
    q: '下列哪一個「不是」正常竇性心律的診斷標準？',
    choices: ['QRS 寬度 > 0.12 秒', '心率 60–100 次/分', '每個 QRS 前均有 P 波', 'PR 間期 0.12–0.20 秒'],
    a: 0,
    expl: 'QRS 寬度正常應 ≤ 0.12 秒（3 小格）。若 QRS > 0.12 秒，可能代表束支傳導阻滯（BBB）或心室傳導異常，不符合正常竇性心律。',
  },
];

let currentQ     = 0;
let score        = 0;
let answered     = new Array(QUIZ_DATA.length).fill(null); // null=未答, true/false=結果
let quizFinished = false;

function initQuiz() {
  renderQuestion(0);
  document.getElementById('quiz-prev-btn').addEventListener('click', () => {
    if (currentQ > 0) { currentQ--; renderQuestion(currentQ); }
  });
  document.getElementById('quiz-next-btn').addEventListener('click', () => {
    if (currentQ < QUIZ_DATA.length - 1) { currentQ++; renderQuestion(currentQ); }
    else showScoreBoard();
  });
  document.getElementById('quiz-restart-btn').addEventListener('click', restartQuiz);
  document.getElementById('quiz-review-btn').addEventListener('click', showReview);
}

function renderQuestion(idx) {
  const item  = QUIZ_DATA[idx];
  const area  = document.getElementById('quiz-question-area');
  area.replaceChildren();

  // 卡片
  const card = document.createElement('div');
  card.className = 'quiz-card';

  const numDiv = document.createElement('div');
  numDiv.className = 'quiz-number';
  numDiv.textContent = `題目 ${idx + 1} / ${QUIZ_DATA.length}`;
  card.appendChild(numDiv);

  const qDiv = document.createElement('div');
  qDiv.className = 'quiz-question';
  qDiv.textContent = item.q;
  card.appendChild(qDiv);

  const choicesDiv = document.createElement('div');
  choicesDiv.className = 'quiz-choices';

  const LABELS = ['A', 'B', 'C', 'D'];
  item.choices.forEach((choice, ci) => {
    const btn = document.createElement('button');
    btn.className = 'choice-btn';
    btn.id = `choice-${idx}-${ci}`;

    const label = document.createElement('span');
    label.className = 'choice-label';
    label.textContent = LABELS[ci];
    btn.appendChild(label);

    const text = document.createElement('span');
    text.textContent = choice;
    btn.appendChild(text);

    // 如果已答過，恢復狀態
    if (answered[idx] !== null) {
      btn.disabled = true;
      if (ci === item.a)         btn.classList.add('correct');
      else if (ci === answered[idx] && answered[idx] !== item.a) btn.classList.add('wrong');
    }

    btn.addEventListener('click', () => handleAnswer(idx, ci, card));
    choicesDiv.appendChild(btn);
  });
  card.appendChild(choicesDiv);

  // 解析區
  const expl = document.createElement('div');
  expl.className = 'quiz-explanation';
  expl.id = `expl-${idx}`;
  expl.textContent = `📖 解析：${item.expl}`;
  if (answered[idx] !== null) expl.classList.add('show');
  card.appendChild(expl);

  area.appendChild(card);

  // 更新進度條
  updateProgress(idx);
}

function handleAnswer(qIdx, choiceIdx, card) {
  if (answered[qIdx] !== null) return;
  answered[qIdx] = choiceIdx;
  const item   = QUIZ_DATA[qIdx];
  const isCorr = choiceIdx === item.a;
  if (isCorr) score++;

  // 更新按鈕外觀
  const buttons = card.querySelectorAll('.choice-btn');
  buttons.forEach((btn, ci) => {
    btn.disabled = true;
    if (ci === item.a)  btn.classList.add('correct');
    if (ci === choiceIdx && !isCorr) btn.classList.add('wrong');
  });

  // 顯示解析
  document.getElementById(`expl-${qIdx}`).classList.add('show');

  // 啟用下一題按鈕
  const nextBtn = document.getElementById('quiz-next-btn');
  nextBtn.disabled = false;
  if (qIdx === QUIZ_DATA.length - 1) {
    nextBtn.textContent = '查看成績 →';
  }

  updateProgress(qIdx);
  document.getElementById('quiz-score-text').textContent = `得分：${score}`;
}

function updateProgress(idx) {
  const fill    = document.getElementById('quiz-progress-fill');
  const text    = document.getElementById('quiz-progress-text');
  const prevBtn = document.getElementById('quiz-prev-btn');
  const nextBtn = document.getElementById('quiz-next-btn');

  const pct = ((idx + 1) / QUIZ_DATA.length) * 100;
  fill.style.width = `${pct}%`;
  text.textContent = `第 ${idx + 1} 題 / 共 ${QUIZ_DATA.length} 題`;

  prevBtn.disabled = idx === 0;
  if (!quizFinished) {
    nextBtn.disabled = answered[idx] === null;
    nextBtn.textContent = idx === QUIZ_DATA.length - 1 ? '查看成績 →' : '下一題 →';
  }
}

function showScoreBoard() {
  quizFinished = true;
  document.getElementById('quiz-question-area').style.display = 'none';
  document.getElementById('quiz-nav').style.display = 'none';
  document.getElementById('quiz-progress-wrap').style.display = 'none';

  const board = document.getElementById('quiz-score-board');
  board.style.display = 'block';
  document.getElementById('score-num').textContent = score;

  const pct = score / QUIZ_DATA.length;
  let msg, detail;
  if (pct >= 0.9) {
    msg = '🏆 優秀！心電圖判讀達人！';
    detail = '你對心電圖的理解非常深入，繼續保持！';
    document.getElementById('score-circle').style.borderColor = 'var(--ecg-green)';
  } else if (pct >= 0.7) {
    msg = '👍 不錯！再複習幾個重點';
    detail = '大部分題目都掌握了，可回顧答錯的題目加強。';
    document.getElementById('score-circle').style.borderColor = 'var(--ecg-blue)';
  } else if (pct >= 0.5) {
    msg = '📚 繼續加油！';
    detail = '建議回到「基礎課程」模組複習，再來挑戰一次。';
    document.getElementById('score-circle').style.borderColor = 'var(--ecg-yellow)';
  } else {
    msg = '💪 加油！別灰心，多練習就好';
    detail = '心電圖判讀需要反覆練習，從基礎課程開始吧！';
    document.getElementById('score-circle').style.borderColor = 'var(--ecg-red)';
  }
  document.getElementById('score-msg').textContent    = msg;
  document.getElementById('score-detail').textContent = detail;
}

function restartQuiz() {
  score        = 0;
  currentQ     = 0;
  answered     = new Array(QUIZ_DATA.length).fill(null);
  quizFinished = false;

  document.getElementById('quiz-score-board').style.display  = 'none';
  document.getElementById('quiz-review-area').style.display  = 'none';
  document.getElementById('quiz-question-area').style.display = '';
  document.getElementById('quiz-nav').style.display          = '';
  document.getElementById('quiz-progress-wrap').style.display = '';
  document.getElementById('quiz-score-text').textContent     = '得分：0';

  renderQuestion(0);
}

function showReview() {
  const reviewArea = document.getElementById('quiz-review-area');
  reviewArea.style.display = 'block';
  reviewArea.replaceChildren();

  const title = document.createElement('h3');
  title.textContent = '📋 全部題目解析';
  title.style.cssText = 'color:var(--text-primary);font-size:1rem;margin-bottom:1rem;';
  reviewArea.appendChild(title);

  QUIZ_DATA.forEach((item, idx) => {
    const card = document.createElement('div');
    card.className = 'quiz-card';
    card.style.marginBottom = '1rem';

    const isCorr = answered[idx] === item.a;
    const tag = document.createElement('div');
    tag.style.cssText = `font-size:0.72rem;font-weight:700;margin-bottom:0.3rem;color:${isCorr ? 'var(--ecg-green)' : 'var(--ecg-red)'};`;
    tag.textContent = `題目 ${idx + 1} — ${isCorr ? '✅ 正確' : '✖ 答錯'}`;
    card.appendChild(tag);

    const q = document.createElement('div');
    q.style.cssText = 'font-size:0.88rem;font-weight:600;color:var(--text-primary);margin-bottom:0.5rem;';
    q.textContent = item.q;
    card.appendChild(q);

    const ansDiv = document.createElement('div');
    ansDiv.style.cssText = 'font-size:0.82rem;color:var(--ecg-green);margin-bottom:0.4rem;';
    ansDiv.textContent = `✔ 正確答案：${item.choices[item.a]}`;
    card.appendChild(ansDiv);

    const expl = document.createElement('div');
    expl.style.cssText = 'font-size:0.8rem;color:var(--text-secondary);';
    expl.textContent = `📖 ${item.expl}`;
    card.appendChild(expl);

    reviewArea.appendChild(card);
  });

  reviewArea.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// ═══════════════════════════════════════════════
// 7. 上傳分析
// ═══════════════════════════════════════════════
function initUploadAnalysis() {
  const zone      = document.getElementById('upload-zone');
  const input     = document.getElementById('ecg-file-input');
  const canvas    = document.getElementById('ecg-canvas-preview');
  const previewContainer = document.getElementById('preview-container');
  const scanLaser = document.getElementById('scan-laser');
  const analyzeBtn = document.getElementById('analyze-btn');
  const result    = document.getElementById('analysis-result');
  const resultTitle = document.getElementById('result-title');
  const resultBody  = document.getElementById('result-body');
  const resultIcon  = document.getElementById('result-status-icon');
  
  const interactivePanel = document.getElementById('upload-interactive-panel');
  const leadCheckBtns = document.querySelectorAll('.lead-check-btn');
  const genderSelect = document.getElementById('patient-gender');
  const ageSelect = document.getElementById('patient-age');

  if (!zone) return;
  let uploadedFile = null;

  // 綁定導程標記按鈕點擊事件
  leadCheckBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      if (analyzeBtn.disabled) return;
      btn.classList.toggle('checked');
    });
  });

  // 拖曳高亮
  zone.addEventListener('dragover', e => { e.preventDefault(); zone.classList.add('drag-over'); });
  zone.addEventListener('dragleave', () => zone.classList.remove('drag-over'));
  zone.addEventListener('drop', e => {
    e.preventDefault();
    zone.classList.remove('drag-over');
    const file = e.dataTransfer.files[0];
    if (file && file.type.startsWith('image/')) loadFile(file);
  });

  input.addEventListener('change', e => {
    const file = e.target.files[0];
    if (file) loadFile(file);
  });

  function loadFile(file) {
    uploadedFile = file;
    const img = new Image();
    img.onload = () => {
      canvas.width  = img.naturalWidth;
      canvas.height = img.naturalHeight;
      if (previewContainer) previewContainer.style.display = 'block';
      canvas.style.display = 'block';
      canvas.getContext('2d').drawImage(img, 0, 0);
      URL.revokeObjectURL(img.src);
    };
    img.src = URL.createObjectURL(file);
    result.style.display = 'none';

    // 顯示互動標記面板
    if (interactivePanel) {
      interactivePanel.style.display = 'block';
    }

    // 清除先前點選狀態
    leadCheckBtns.forEach(btn => btn.classList.remove('checked'));

  }

  analyzeBtn.addEventListener('click', () => {
    if (!uploadedFile) {
      alert('請先上傳心電圖圖檔！');
      return;
    }
    // 啟動雷射掃描動畫
    if (scanLaser) {
      scanLaser.classList.add('scanning');
    }
    analyzeBtn.disabled = true;
    result.style.display = 'none';

    setTimeout(() => {
      // 停止掃描
      if (scanLaser) {
        scanLaser.classList.remove('scanning');
      }
      analyzeBtn.disabled = false;
      result.style.display = 'block';

      // 清除舊 class 和內聯樣式
      result.classList.remove('stemi', 'vt', 'normal');
      resultIcon.textContent = '';
      resultTitle.style.color = ''; 

      // 1. 搜集勾選的導程
      const selectedLeads = [];
      leadCheckBtns.forEach(btn => {
        if (btn.classList.contains('checked')) {
          selectedLeads.push(btn.dataset.lead);
        }
      });

      // 2. 判斷相鄰導程組合
      const inferiorLeads = ['II', 'III', 'aVF'].filter(l => selectedLeads.includes(l));
      const septalLeads    = ['V1', 'V2'].filter(l => selectedLeads.includes(l));
      const anteriorLeads  = ['V3', 'V4'].filter(l => selectedLeads.includes(l));
      const lateralLeads   = ['I', 'aVL', 'V5', 'V6'].filter(l => selectedLeads.includes(l));

      const isInferior = inferiorLeads.length >= 2;
      const isSeptal   = septalLeads.length >= 2;
      const isAnterior = anteriorLeads.length >= 2 || (selectedLeads.includes('V2') && selectedLeads.includes('V3')) || (selectedLeads.includes('V1') && selectedLeads.includes('V3')) || (selectedLeads.includes('V2') && selectedLeads.includes('V4'));
      const isLateral  = lateralLeads.length >= 2;

      // 總結胸前導程 (V1-V6 任何相鄰2個都算)
      let chestContiguous = false;
      const chestLeadsOrder = ['V1', 'V2', 'V3', 'V4', 'V5', 'V6'];
      for (let i = 0; i < chestLeadsOrder.length - 1; i++) {
        if (selectedLeads.includes(chestLeadsOrder[i]) && selectedLeads.includes(chestLeadsOrder[i+1])) {
          chestContiguous = true;
          break;
        }
      }

      // 3. STEMI 分區診斷邏輯
      if (isInferior || isSeptal || isAnterior || isLateral || chestContiguous) {
        result.classList.add('stemi');
        resultTitle.className = 'result-title stemi';
        resultIcon.textContent = 'ST↑';

        let locations = [];
        let arteries = [];
        let clinicalAdvice = '🚨 ACLS 2025 急性冠狀動脈症候群（ACS）院前處置重點：<br>';

        if (isInferior) {
          locations.push('下壁 (Inferior)');
          arteries.push('RCA (右冠狀動脈)');
          clinicalAdvice += '1. 下壁 STEMI 應加做右側導程（尤其 V4R）評估右心室梗塞。<br>2. 若低血壓或疑似右心室梗塞，硝酸甘油可能使血壓惡化，須依禁忌與在地流程使用；並確認近期未使用 PDE-5 抑制劑。<br>3. 依血流動力學與醫療指導審慎補液，避免例行大量輸液。<br>';
        }
        
        // 胸前導程定位
        if (isSeptal && !isAnterior) {
          locations.push('前中膈 (Anteroseptal)');
          arteries.push('LAD (左前降支)');
        } else if (isAnterior && !isSeptal) {
          locations.push('前壁 (Anterior)');
          arteries.push('LAD (左前降支)');
        } else if (isSeptal || isAnterior || chestContiguous) {
          const elevatedChest = chestLeadsOrder.filter(l => selectedLeads.includes(l));
          if (elevatedChest.length >= 4) {
            locations.push('廣泛前壁 (Extensive Anterior)');
            arteries.push('LAD (左前降支) 近端');
            clinicalAdvice += '1. 廣泛前壁梗塞可能合併心因性休克及致命性心律不整，須持續監測意識、心律與血壓。<br>2. 備妥去顫器並依病況建立靜脈或骨內通路。<br>';
          } else {
            locations.push('前壁 (Anterior)');
            arteries.push('LAD (左前降支)');
          }
        }

        if (isLateral) {
          locations.push('側壁 (Lateral)');
          arteries.push('LCx (左迴旋支) 或 LAD 側支');
        }

        arteries = [...new Set(arteries)];

        resultTitle.textContent = `🔴 判讀結果：疑似 STEMI（${locations.join(' ＋ ')}）`;
        
        let bodyText = `根據學員標記的導程：[ ${selectedLeads.join(', ')} ]，出現相鄰導程 ST 段抬高的組合；仍須確認實際振幅已達性別／年齡門檻。<br><br>`;
        bodyText += `📍 推測梗塞區域：${locations.join(' 與 ')}<br>`;
        bodyText += `🩸 常見相關血管：${arteries.join(' 或 ')}（僅供定位練習）<br><br>`;
        bodyText += clinicalAdvice + '<br>📌 核心目標：院前通報並迅速轉送具 PCI 能力醫院；再灌流時效依當地 STEMI 系統與醫院流程執行。抗血小板及其他藥物須依在地醫囑／預立醫療流程。';
        
        resultBody.innerHTML = bodyText;
      } 
      // 4. 勾選了但未達相鄰導程標準
      else if (selectedLeads.length > 0) {
        result.classList.add('normal');
        resultTitle.className = 'result-title';
        resultTitle.style.color = 'var(--ecg-yellow)';
        resultTitle.textContent = '⚠️ 判讀結果：局部 ST 段異常 (未達 STEMI 標準)';
        
        resultIcon.textContent = 'ST?';
        let bodyText = `您標記了導程：[ ${selectedLeads.join(', ')} ] 出現 ST 段抬高。<br><br>`;
        bodyText += `典型 STEMI 判讀要求至少兩個相鄰導程同步出現達門檻的 J 點 ST 段抬高：<br>`;
        bodyText += `- 肢體導程 (I, II, III, aVL, aVF) 相鄰組合需 ≥ 1mm 抬高。<br>`;
        bodyText += `- V2–V3：男性 ≥40 歲 ≥2 mm、男性 <40 歲 ≥2.5 mm、女性 ≥1.5 mm；其他導程一般 ≥1 mm。<br><br>`;
        bodyText += `由於您標記的導程未成對相鄰，暫不符合典型 STEMI 標準。然而，仍需警惕早期心肌梗塞、非典型 ACS 或其他心臟疾患。建議：<br>`;
        bodyText += `1. 症狀持續或變化時，依流程重複 12 導程心電圖並比較動態變化。<br>`;
        bodyText += `2. 結合症狀、生命徵象、既往心電圖與院內心肌標記物進行整體評估。`;
        
        resultBody.innerHTML = bodyText;
      } 
      // 5. 完全沒有勾選任何導程
      else {
        result.classList.add('normal');
        resultTitle.className = 'result-title normal';
        resultTitle.textContent = '🟢 標記結果：未選取 ST 段抬高導程';
        resultBody.textContent = '這只表示學員未標記 ST 段抬高，不代表心電圖正常，也不能排除 NSTEMI、早期 STEMI、後壁梗塞或其他危急病況。若有疑似 ACS 症狀，仍須持續監測、重複心電圖並依流程送醫。';
        resultIcon.textContent = 'ECG';
      }
    }, 1500);
  });
}

// AI STEMI 教學初篩：圖片只送往同源後端，API Key 不進入瀏覽器。
function initAIUploadAnalysis() {
  const zone = document.getElementById('upload-zone');
  const input = document.getElementById('ecg-file-input');
  const canvas = document.getElementById('ecg-canvas-preview');
  const previewContainer = document.getElementById('preview-container');
  const scanLaser = document.getElementById('scan-laser');
  const panel = document.getElementById('upload-interactive-panel');
  const analyzeBtn = document.getElementById('analyze-btn');
  const result = document.getElementById('analysis-result');
  const resultTitle = document.getElementById('result-title');
  const resultBody = document.getElementById('result-body');
  const resultIcon = document.getElementById('result-status-icon');
  const gender = document.getElementById('patient-gender');
  const age = document.getElementById('patient-age');
  if (!zone || !input || !canvas || !analyzeBtn) return;

  let imageDataUrl = '';
  let uploadedFileName = '';

  function showMessage(title, message, kind = 'vt', icon = 'AI') {
    result.className = `analysis-result ${kind}`;
    result.style.display = 'block';
    resultTitle.className = 'result-title';
    resultTitle.textContent = title;
    resultBody.textContent = message;
    resultIcon.textContent = icon;
  }

  function appendLine(label, value) {
    if (!value) return;
    const p = document.createElement('p');
    const b = document.createElement('strong');
    b.textContent = `${label}：`;
    p.append(b, document.createTextNode(value));
    resultBody.appendChild(p);
  }

  function appendList(label, values) {
    if (!Array.isArray(values) || values.length === 0) return;
    const wrap = document.createElement('div');
    const b = document.createElement('strong');
    b.textContent = `${label}：`;
    const ul = document.createElement('ul');
    values.forEach(value => {
      const li = document.createElement('li');
      li.textContent = value;
      ul.appendChild(li);
    });
    wrap.append(b, ul);
    resultBody.appendChild(wrap);
  }

  function inferSTEMITerritories(leads) {
    const normalized = new Set((leads || []).map(v => String(v).trim().toUpperCase()));
    const count = names => names.filter(name => normalized.has(name.toUpperCase())).length;
    const found = [];
    const add = (territory, support, artery) => found.push({ territory, support, artery });

    if (count(['II','III','aVF']) >= 2) add('下壁', 'II、III、aVF', '常見 RCA；亦可能 LCx');
    if (count(['V1','V2','V3','V4']) >= 2) add('前間壁／前壁', 'V1–V4', '常見 LAD');
    if (count(['I','aVL']) === 2) add('高側壁', 'I、aVL', '可能 LCx 或 LAD 對角支');
    if (count(['I','aVL','V5','V6']) >= 2) add('側壁', 'I、aVL、V5、V6', '可能 LCx 或 LAD 對角支');
    if (count(['V7','V8','V9']) >= 2) add('後壁', 'V7–V9', '可能 RCA 或 LCx');
    if (count(['V3R','V4R']) >= 1) add('右心室', 'V3R、V4R', '常見近端 RCA');
    return found;
  }

  function appendTerritoryCards(leads, fallbackTerritory, fallbackArtery) {
    const territories = inferSTEMITerritories(leads);
    if (!territories.length && fallbackTerritory) {
      territories.push({ territory: fallbackTerritory, support: (leads || []).join('、') || '需人工覆核', artery: fallbackArtery || '無法僅由導程確定' });
    }
    if (!territories.length) return;
    const section = document.createElement('section');
    section.className = 'ai-territory-section';
    const title = document.createElement('strong');
    title.textContent = 'ST 上升導程與疑似梗塞區域：';
    const grid = document.createElement('div');
    grid.className = 'ai-territory-grid';
    territories.forEach(item => {
      const card = document.createElement('article');
      const h = document.createElement('h4');
      h.textContent = item.territory;
      const leadLine = document.createElement('p');
      leadLine.textContent = `對應導程：${item.support}`;
      const arteryLine = document.createElement('p');
      arteryLine.textContent = `可能血管：${item.artery}`;
      card.append(h, leadLine, arteryLine);
      grid.appendChild(card);
    });
    const caution = document.createElement('small');
    caution.textContent = '壁別與相關血管為教學推測，不能只憑導程分布確定罪犯血管。';
    section.append(title, grid, caution);
    resultBody.appendChild(section);
  }

  function renderAIResult(data) {
    resultBody.replaceChildren();
    const states = {
      suspected_stemi: { title: '🔴 AI 初篩：疑似 STEMI，需立即人工覆核', cls: 'stemi', icon: 'ST↑' },
      criteria_not_met: { title: '🟢 AI 初篩：影像上未達典型 STEMI 條件', cls: 'normal', icon: 'ECG' },
      uninterpretable: { title: '🟡 AI 初篩：目前影像無法可靠判讀', cls: 'vt', icon: '?' }
    };
    const state = states[data.status] || states.uninterpretable;
    result.className = `analysis-result ${state.cls}`;
    result.style.display = 'block';
    resultTitle.className = 'result-title';
    resultTitle.textContent = state.title;
    resultIcon.textContent = state.icon;

    appendLine('影像品質', data.image_quality);
    appendLine('完整 12 導程', data.is_complete_12_lead ? '是' : '否／無法確認');
    appendLine('校正訊號', data.calibration_visible ? '可辨識' : '不可辨識');
    appendLine('疑似 ST 抬高導程', (data.suspected_elevated_leads || []).join('、') || '未辨識');
    appendLine('相鄰導程條件', data.contiguous_leads_met ? '疑似符合' : '未確認符合');
    appendTerritoryCards(data.suspected_elevated_leads, data.suspected_territory, data.suspected_artery);
    appendLine('模型信心', data.confidence || 'low');
    appendList('判斷理由', data.reasons);
    appendList('限制', data.limitations);
    appendLine('建議', data.recommended_action);

    const warning = document.createElement('div');
    warning.className = 'ai-result-warning';
    warning.textContent = '本結果為 AI 教學初篩，不可用來排除 ACS、延誤送醫或取代合格醫療人員判讀。';
    resultBody.appendChild(warning);
  }

  function loadFile(file) {
    if (!file.type.startsWith('image/')) {
      showMessage('不支援的檔案', '請上傳 JPG、PNG 或 WebP 心電圖圖片。');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      showMessage('圖片過大', '請上傳小於 10 MB 的圖片。');
      return;
    }
    const img = new Image();
    img.onload = () => {
      const maxSide = 2200;
      const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
      canvas.width = Math.round(img.naturalWidth * scale);
      canvas.height = Math.round(img.naturalHeight * scale);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      imageDataUrl = canvas.toDataURL('image/jpeg', 0.92);
      uploadedFileName = file.name;
      canvas.style.display = 'block';
      if (previewContainer) previewContainer.style.display = 'block';
      if (panel) panel.style.display = 'block';
      result.style.display = 'none';
      analyzeBtn.disabled = false;
      URL.revokeObjectURL(img.src);
    };
    img.onerror = () => showMessage('圖片讀取失敗', '請重新選擇清楚、完整的心電圖圖片。');
    img.src = URL.createObjectURL(file);
  }

  zone.addEventListener('dragover', event => { event.preventDefault(); zone.classList.add('drag-over'); });
  zone.addEventListener('dragleave', () => zone.classList.remove('drag-over'));
  zone.addEventListener('drop', event => {
    event.preventDefault();
    zone.classList.remove('drag-over');
    const file = event.dataTransfer.files[0];
    if (file) loadFile(file);
  });
  input.addEventListener('change', event => {
    const file = event.target.files[0];
    if (file) loadFile(file);
  });

  analyzeBtn.disabled = true;
  analyzeBtn.addEventListener('click', async () => {
    if (!imageDataUrl) return;
    analyzeBtn.disabled = true;
    analyzeBtn.textContent = 'AI 正在分析影像…';
    result.style.display = 'none';
    if (scanLaser) scanLaser.classList.add('scanning');

    try {
      if (location.protocol === 'file:') {
        throw new Error('請透過後端伺服器網址開啟網站，不能直接使用 file:// 執行 AI 分析。');
      }
      const response = await fetch('/api/analyze-ecg', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageDataUrl,
          fileName: uploadedFileName,
          gender: gender?.value || 'unknown',
          ageGroup: age?.value || 'unknown'
        })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'AI 服務暫時無法完成分析。');
      renderAIResult(data);
    } catch (error) {
      showMessage('AI 初篩尚未完成', error.message, 'vt', '!');
    } finally {
      if (scanLaser) scanLaser.classList.remove('scanning');
      analyzeBtn.disabled = false;
      analyzeBtn.textContent = '🤖 重新進行 AI STEMI 初篩';
    }
  });
}

// ═══════════════════════════════════════════════
// 8. 心律判讀練習模組
// ═══════════════════════════════════════════════

// 教學心律的醫學波形定義（歸一化振幅）
const RHYTHM_DEFS = {
  nsr: {
    name: '正常竇性心律（Normal Sinus Rhythm）',
    rate: 75,
    color: '#00FF88',
    info: {
      title: '🟢 正常竇性心律',
      criteria: ['心率 60–100 次/分，節律規則','每個 QRS 前有 P 波，形態一致','PR 間期 0.12–0.20 秒（3–5 小格）','QRS 寬度 ≤ 0.12 秒（3 小格以內）','ST 段貼近基線，T 波直立（aVR 除外）'],
      action: '✅ 正常心律不代表無危急病況，仍須結合臨床症狀（胸痛、意識改變、血壓異常）整體評估。'
    }
  },
  stemi: {
    name: 'ST段抬高型心肌梗塞（STEMI）',
    rate: 85,
    color: '#FF4E6A',
    info: {
      title: '🔴 ST段抬高型心肌梗塞（STEMI）',
      criteria: [
        '相鄰兩個以上導程 ST 段抬高',
        '肢體導程 (I, II, III, aVL, aVF) 抬高 ≥ 1 mm',
        'V2–V3：男 ≥40歲 ≥2 mm、男 <40歲 ≥2.5 mm、女 ≥1.5 mm；其他導程一般 ≥1 mm',
        '可見超急性 T 波（高尖T）或病理性 Q 波',
        '後壁梗塞：V1–V3 ST 段下降為等位改變'
      ],
      action: '🚨 院前處置核心：立即通報並轉送具 PCI 能力醫院；再灌流與用藥依當地 STEMI 系統、預立醫囑及禁忌執行，並持續監測致命性心律。'
    }
  },
  svt: {
    name: '規則窄 QRS 上心室頻脈（SVT）',
    rate: 170,
    color: '#FFD166',
    info: {
      title: '🟡 規則窄 QRS 上心室頻脈（SVT）',
      criteria: ['心率常為 150–250 次/分，R-R 間距極規則','QRS 窄（≤ 0.12 秒）；若原有束支傳導阻滯則可能變寬','P 波常埋在 QRS 內或不可見','AVNRT 可在 QRS 終末看到很小的逆行 P 波','SVT 是上心室頻脈總稱，仍須與 AFL 2:1 傳導、竇性頻脈及其他窄 QRS 頻脈鑑別'],
      action: '⚠️ 規則窄 QRS 心搏過速：穩定者依流程嘗試迷走刺激與 Adenosine；不穩定者立即同步整流，初始能量依設備建議與 2025 ACLS 流程設定（規則窄 QRS 常用 100 J）。'
    }
  },
  psvt: {
    name: '陣發性上心室頻脈（PSVT）', rate: 180, color: '#FACC15',
    info: {
      title: '🟡 陣發性上心室頻脈（PSVT）',
      criteria: ['突發、突止的規則窄 QRS 心搏過速（本動畫呈現發作中的持續片段）','心率多為 150–250 次/分','P 波常被 QRS 或 T 波遮蔽；AVNRT 可見 QRS 後逆行 P 波','QRS 通常 < 0.12 秒','確認「陣發性」需觀察到突然開始或終止；並與竇性頻脈、AFL 2:1 傳導及其他 SVT 鑑別'],
      action: '⚠️ 穩定且規則窄 QRS：依流程先迷走刺激，再考慮 Adenosine；血流動力學不穩定時同步整流。'
    }
  },
  af: {
    name: '心房顫動（Atrial Fibrillation, AF）', rate: 110, color: '#06B6D4',
    info: {
      title: '🔵 心房顫動（AF）',
      criteria: ['沒有一致 P 波；基線可見細小、不規則的 f 波','R-R 間距完全不規則（irregularly irregular）','QRS 通常窄，除非合併束支傳導阻滯或心室預激','心室率依房室結傳導而異','須與 AFL 的規則鋸齒 F 波及固定傳導比鑑別'],
      action: '⚠️ 依血流動力學穩定性、症狀、發作時間與血栓風險處置；不穩定心搏過速考慮同步整流，長期抗凝與節律策略須由醫療團隊評估。'
    }
  },
  afl: {
    name: '心房撲動（Atrial Flutter, AFL）', rate: 150, color: '#38BDF8',
    info: {
      title: '🔷 心房撲動（AFL，不是 AF）',
      criteria: ['規則鋸齒狀 F 波，心房率通常約 250–350 次/分','常見 2:1 房室傳導，心室率約 150 次/分','固定傳導比時 R-R 規則；變動傳導時可不規則','通常沒有正常等電位基線','應與 AF 的不規則顫動基線及絕對不規則 R-R 鑑別'],
      action: '⚠️ 依病人穩定性與心室率處置；不穩定心搏過速考慮同步整流。抗凝與長期節律策略需由醫療團隊完整評估。'
    }
  },
  vt: {
    name: '心室頻脈（Ventricular Tachycardia）',
    rate: 160,
    color: '#FF4E6A',
    info: {
      title: '🔴 心室頻脈（VT）',
      criteria: ['心率 100–250 次/分（多為 150–200 bpm）','QRS 寬且怪異（≥ 0.12 秒），形態異常','通常無正常 P 波，或 P 波與 QRS 無關（房室分離）','節律多半規則','可能伴隨或退化為心室顫動（VF）'],
      action: '🚨 有脈：先評估穩定性，不穩定立即同步整流（規則寬 QRS 常用 100 J，依設備／流程調整）。無脈：立即 CPR 與非同步去顫；能量依製造商建議，未知時使用設備可用最大能量。'
    }
  },
  tdp: {
    name: '尖端扭轉型心室頻脈（Torsades de Pointes）', rate: 250, color: '#F472B6',
    info: {
      title: '🩷 尖端扭轉型心室頻脈（TdP）',
      criteria: ['多形性寬 QRS 心搏過速','QRS 振幅與電軸呈週期性改變，外觀繞基線扭轉','常與 QT 延長、低血鉀、低血鎂或 QT 延長藥物相關','可能自行終止、反覆發作或惡化為 VF','與單形性 VT 的固定 QRS 形態不同'],
      action: '🚨 無脈或不穩定多形性 VT：依可去顫心律處置並立即非同步去顫；TdP 應矯正誘因並依流程給予 Magnesium。'
    }
  },
  vf: {
    name: '心室顫動（Ventricular Fibrillation）',
    rate: 0,
    color: '#FF4E6A',
    info: {
      title: '⚫ 心室顫動（VF）',
      criteria: ['完全混亂、不規則、無法辨識的波形','無 P 波、無 QRS、無 T 波','振幅高低不一（粗 VF vs. 細 VF）','心臟無有效排血 → 無脈搏 → 心跳停止'],
      action: '🚨 立即高品質 CPR 並儘快非同步去顫；雙相波能量依製造商建議，未知時使用設備可用最大能量。每 2 分鐘更換按壓者並盡量縮短中斷。'
    }
  },
  sb: {
    name: '竇性心搏過緩（Sinus Bradycardia）',
    rate: 40,
    color: '#7CD4FD',
    info: {
      title: '🩵 竇性心搏過緩（Sinus Bradycardia）',
      criteria: ['心率 < 60 次/分','P 波正常，每個 QRS 前均有 P 波','PR 間期、QRS 寬度均正常','TP 段延長（兩次心跳間距變長）'],
      action: '⚠️ 持續性症狀性緩脈：Atropine 1 mg IV，每 3–5 分鐘重複，總量最多 3 mg；無效時準備體外節律、Dopamine 或 Epinephrine 輸注，並依在地流程處置。'
    }
  },
  avb1: {
    name: '一度房室傳導阻滯（First-degree AV Block）', rate: 70, color: '#FDBA74',
    info: {
      title: '🟤 一度房室傳導阻滯',
      criteria: ['每個 P 波後都有 QRS（1:1 傳導）','PR 間期固定但延長 > 0.20 秒','P-P 與 R-R 間距規則','QRS 可窄或合併其他傳導異常','不是漏搏型房室阻滯'],
      action: '📌 多數無症狀者以監測及評估可逆原因為主；若有症狀或合併其他傳導異常，需進一步醫療評估。'
    }
  },
  avb2m1: {
    name: '二度Ⅰ型房室阻滯（Mobitz I／Wenckebach）', rate: 68, color: '#FB923C',
    info: {
      title: '🟠 二度Ⅰ型 AVB（Wenckebach）',
      criteria: ['PR 間期逐搏延長，直到一個 P 波後 QRS 脫落','脫落後 PR 間期重新變短，週期重複','P-P 間距通常規則','R-R 呈群搏，逐漸縮短後出現停頓','常位於 AV node，QRS 多半窄'],
      action: '⚠️ 評估症狀與灌流；症狀性緩脈依 ACLS 緩脈流程處置並準備節律治療。'
    }
  },
  avb2m2: {
    name: '二度Ⅱ型房室阻滯（Mobitz II）', rate: 47, color: '#F97316',
    info: {
      title: '🟧 二度Ⅱ型 AVB（Mobitz II）',
      criteria: ['傳導搏的 PR 間期固定','部分 P 波突然沒有後續 QRS','P-P 間距規則，R-R 因漏搏而不規則','常為 His-Purkinje 系統阻滯，QRS 可能寬','可能進展為完全房室阻滯'],
      action: '🚨 屬高風險傳導阻滯；即使暫時穩定也需密切監測並及早準備經皮節律與專科處置。'
    }
  },
  avb3: {
    name: '三度房室傳導阻滯（Complete AV Block）',
    rate: 35,
    color: '#FB923C',
    info: {
      title: '🟠 三度房室傳導阻滯（Complete AV Block）',
      criteria: ['P 波規則出現（心房率 60–100 次/分）','QRS 完全與 P 波無關（房室分離）','心室靠逸搏節律維持（30–45 bpm），QRS 可能寬','P 波可能落在 QRS 前、中、後，PR 間期不固定','為最嚴重的房室傳導阻滯'],
      action: '🚨 緊急處置：Atropine 通常無效；立即準備體外節律器（TCP），考慮 Dopamine/Epinephrine 維持血壓，準備永久心律器植入。'
    }
  },
  pea: {
    name: 'PEA 情境：有組織電氣活動但無脈搏',
    rate: 55,
    color: '#A78BFA',
    info: {
      title: '🟣 PEA 是臨床診斷，不是特定心電圖波形',
      criteria: ['螢幕僅示範一種可能出現的有組織電氣活動','PEA 可呈現窄或寬 QRS、快或慢等多種外觀','診斷關鍵是有電氣活動但確認無中央脈搏','不可只看監視器波形判定 PEA；須立即評估患者'],
      action: '🚨 立即 CPR 並處置 5H5T：低血容、低血氧、酸中毒、低／高血鉀、低體溫；張力性氣胸、心包填塞、毒物、肺血栓、冠狀動脈血栓。'
    }
  }
};

// 挑戰模式題庫
const CHALLENGE_POOL = [
  { rhythm: 'nsr', distractors: ['svt','af','sb'] },
  { rhythm: 'svt', distractors: ['nsr','vt','afl'] },
  { rhythm: 'psvt', distractors: ['svt','afl','vt'] },
  { rhythm: 'af', distractors: ['afl','svt','nsr'] },
  { rhythm: 'afl', distractors: ['af','psvt','svt'] },
  { rhythm: 'vt',  distractors: ['vf','svt','nsr'] },
  { rhythm: 'tdp', distractors: ['vt','vf','svt'] },
  { rhythm: 'vf',  distractors: ['vt','tdp','svt'] },
  { rhythm: 'sb',  distractors: ['avb3','nsr','af'] },
  { rhythm: 'avb1', distractors: ['nsr','avb2m1','avb3'] },
  { rhythm: 'avb2m1', distractors: ['avb1','avb2m2','avb3'] },
  { rhythm: 'avb2m2', distractors: ['avb1','avb2m1','avb3'] },
  { rhythm: 'avb3',distractors: ['sb','af','nsr'] },
];

function initPractice() {
  const canvas       = document.getElementById('practice-ecg-canvas');
  if (!canvas) return;
  const ctx          = canvas.getContext('2d');

  // UI 元素
  const rateDisplay      = document.getElementById('practice-rate-display');
  const rhythmDisplay    = document.getElementById('practice-rhythm-display');
  const rhythmSelector   = document.getElementById('practice-rhythm-selector');
  const infoCard         = document.getElementById('practice-info-card');
  const infoTitle        = document.getElementById('practice-info-title');
  const infoList         = document.getElementById('practice-info-list');
  const infoAction       = document.getElementById('practice-info-action');
  const challengeArea    = document.getElementById('practice-challenge-area');
  const challengeChoices = document.getElementById('practice-challenge-choices');
  const challengeResult  = document.getElementById('practice-challenge-result');
  const challengeNext    = document.getElementById('practice-challenge-next');
  const scoreDisplay     = document.getElementById('practice-score-display');
  const learnBtn         = document.getElementById('practice-mode-learn');
  const challengeBtn     = document.getElementById('practice-mode-challenge');

  // 狀態
  let currentRhythm = 'nsr';
  let practiceMode  = 'learn';  // 'learn' | 'challenge'
  let animId        = null;
  let offset        = 0;
  let challengeScore = 0;
  let challengeTotal = 0;
  let challengeQueue = [];
  let challengeCurrent = null;
  let challengeAnswered = false;

  // 畫布尺寸
  function resizeCanvas() {
    const wrap = canvas.parentElement;
    canvas.width  = wrap.clientWidth || 700;
    canvas.height = Math.min(220, window.innerHeight * 0.25);
  }
  resizeCanvas();
  window.addEventListener('resize', () => { resizeCanvas(); });

  // ─── 數學化平滑心電圖波形生成器 ───────────────────
  // ─── 數學化平滑心電圖波形生成器 (委派至共享函數) ───────────────────
  function getNormalBeat(t) { return getNormalBeatShared(t); }
  function getWideQRS(t) { return getWideQRSShared(t); }
  function getSinusBeat(x_abs, cyclePx, activePx) { return getSinusBeatShared(x_abs, cyclePx, activePx); }
  function getSVTBeat(x_abs, cyclePx) { return getSVTBeatShared(x_abs, cyclePx); }
  function getVTValue(x_abs, cyclePx) { return getVTValueShared(x_abs, cyclePx); }
  function getVFValue(x_abs) { return getVFValueShared(x_abs); }
  function getAVB3Value(x_abs, pCycle, qCycle, W) { return getAVB3ValueShared(x_abs, pCycle, qCycle, W); }

  // ─── 統一繪圖渲染器 ────────────────────────────────
  function drawECGWave(rhythmKey) {
    const W = canvas.width, H = canvas.height;
    const amp = H * 0.38;
    const yBase = H * 0.55;
    const def = RHYTHM_DEFS[rhythmKey];

    ctx.clearRect(0, 0, W, H);
    drawGrid(W, H);

    ctx.beginPath();
    ctx.strokeStyle = def.color;
    ctx.lineWidth   = 2.2;
    ctx.shadowColor = def.color;
    ctx.shadowBlur  = 6;

    // 計算各心律之週期 (以寬度 W 為基準，保持比例一致)
    const nsrCycle = Math.round(W * 60 / 75 / 2.5);
    const svtCycle = Math.round(W * 60 / 170 / 2.5);
    const psvtCycle = Math.round(W * 60 / 180 / 2.5);
    const sbCycle  = Math.round(W * 60 / 40 / 2.5);
    const peaCycle = Math.round(W * 60 / 55 / 2.5);
    const vtCycle  = Math.round(W * 60 / 160 / 2.5);
    const pCycle   = Math.round(W * 60 / 75 / 2.5);
    const avb1Cycle = Math.round(W * 60 / 70 / 2.5);
    const wenckCycle = Math.round(W * 60 / 90 / 2.5);
    const mobitz2Cycle = Math.round(W * 60 / 75 / 2.5);
    const qCycle   = Math.round(W * 60 / 35 / 2.5);
    const activePx = Math.round(W * 60 / 75 / 2.5);

    for (let px = 0; px < W; px++) {
      const x_abs = px + offset;
      let a = 0;

      if (rhythmKey === 'nsr') {
        a = getSinusBeat(x_abs, nsrCycle, activePx);
      } else if (rhythmKey === 'svt') {
        a = getSVTBeat(x_abs, svtCycle);
      } else if (rhythmKey === 'psvt') {
        a = getPSVTValueShared(x_abs, psvtCycle);
      } else if (rhythmKey === 'af') {
        a = getAFValueShared(x_abs, W);
      } else if (rhythmKey === 'afl') {
        a = getAFLValueShared(x_abs, W);
      } else if (rhythmKey === 'vt') {
        a = getVTValue(x_abs, vtCycle);
      } else if (rhythmKey === 'tdp') {
        a = getTdPValueShared(x_abs, W);
      } else if (rhythmKey === 'vf') {
        a = getVFValue(x_abs);
      } else if (rhythmKey === 'sb') {
        a = getSinusBeat(x_abs, sbCycle, activePx);
      } else if (rhythmKey === 'avb3') {
        a = getAVB3Value(x_abs, pCycle, qCycle, W);
      } else if (['avb1','avb2m1','avb2m2'].includes(rhythmKey)) {
        const blockCycle = rhythmKey === 'avb1' ? avb1Cycle : (rhythmKey === 'avb2m1' ? wenckCycle : mobitz2Cycle);
        a = getAVBlockValueShared(x_abs, blockCycle, rhythmKey);
      } else if (rhythmKey === 'pea') {
        a = getSinusBeat(x_abs, peaCycle, activePx);
      }

      const y = yBase - a * amp;
      if (px === 0) ctx.moveTo(px, y); else ctx.lineTo(px, y);
    }
    ctx.stroke();
    ctx.shadowBlur = 0;
  }

  // 心電圖方格紙背景
  function drawGrid(W, H) {
    drawECGGridShared(ctx, W, H);
  }

  // ─── 主動畫迴圈 ─────────────────────────────────
  function animate() {
    drawECGWave(currentRhythm);
    offset += 2.0; // 滾動速度，以 px/frame 表示
    animId = requestAnimationFrame(animate);
  }

  function startAnimation() {
    if (animId) cancelAnimationFrame(animId);
    animate();
  }

  // ─── 學習模式：更新說明卡 ────────────────────────
  function updateInfoCard(rhythmKey) {
    const def  = RHYTHM_DEFS[rhythmKey];
    const info = def.info;

    infoTitle.textContent = info.title;
    infoList.replaceChildren();
    info.criteria.forEach(c => {
      const li = document.createElement('li');
      const ci = document.createElement('span');
      ci.className   = 'ci';
      ci.textContent = '▶';
      li.appendChild(ci);
      li.append(' ' + c);
      infoList.appendChild(li);
    });
    infoAction.textContent = info.action;

    // 更新 HUD
    rateDisplay.textContent    = rhythmKey === 'pea' ? '⚠️ 波形不等於脈搏' : (def.rate > 0 ? `❤️ ${def.rate} bpm` : '❤️ 無有效脈搏');
    rhythmDisplay.textContent  = practiceMode === 'learn' ? def.name : '';
    rateDisplay.style.color    = def.color;
  }

  // ─── 切換心律（學習模式）────────────────────────
  function switchRhythm(rhythmKey) {
    currentRhythm = rhythmKey;
    document.querySelectorAll('.rhythm-btn').forEach(b => {
      b.classList.toggle('active', b.dataset.rhythm === rhythmKey);
    });
    if (practiceMode === 'learn') updateInfoCard(rhythmKey);
  }

  // ─── 挑戰模式 ────────────────────────────────────
  function buildChallengeQueue() {
    challengeQueue = [...CHALLENGE_POOL].sort(() => Math.random() - 0.5);
  }

  function nextChallengeQuestion() {
    if (challengeQueue.length === 0) {
      // 全部完成，顯示成績
      challengeResult.innerHTML =
        `<strong style="color:var(--ecg-green);font-size:1rem;">🏆 挑戰完成！得分：${challengeScore} / ${challengeTotal}</strong>` +
        `<br><span style="color:var(--text-secondary);font-size:0.85rem;">點擊「下一題」重新開始</span>`;
      challengeResult.style.display = 'block';
      challengeNext.style.display   = 'block';
      challengeNext.textContent      = '🔄 重新挑戰';
      scoreDisplay.textContent       = `得分 ${challengeScore}/${challengeTotal}`;
      challengeAnswered = true;
      return;
    }

    challengeAnswered   = false;
    challengeCurrent    = challengeQueue.pop();
    currentRhythm       = challengeCurrent.rhythm;
    challengeResult.style.display = 'none';
    challengeNext.style.display   = 'none';

    // 更新 HUD（隱藏名稱）
    const def = RHYTHM_DEFS[currentRhythm];
    rateDisplay.textContent   = def.rate > 0 ? `❤️ ${def.rate} bpm` : '❤️ 無有效脈搏';
    rhythmDisplay.textContent = '？ 你能辨識這個心律嗎？';
    rateDisplay.style.color   = '#fff';

    // 建立選項（正確 + 3 個干擾）
    const choices = [currentRhythm, ...challengeCurrent.distractors]
      .sort(() => Math.random() - 0.5);

    challengeChoices.replaceChildren();
    const LABELS = ['A', 'B', 'C', 'D'];
    choices.forEach((rKey, i) => {
      const btn = document.createElement('button');
      btn.className = 'choice-btn';
      const lbl = document.createElement('span');
      lbl.className   = 'choice-label';
      lbl.textContent = LABELS[i];
      btn.appendChild(lbl);
      const txt = document.createElement('span');
      txt.textContent = RHYTHM_DEFS[rKey].name;
      btn.appendChild(txt);
      btn.addEventListener('click', () => handleChallengeAnswer(rKey, btn, choices));
      challengeChoices.appendChild(btn);
    });
  }

  function handleChallengeAnswer(selectedKey, btn, choices) {
    if (challengeAnswered) return;
    challengeAnswered = true;
    challengeTotal++;

    const correct = selectedKey === challengeCurrent.rhythm;
    if (correct) challengeScore++;

    // 標色
    challengeChoices.querySelectorAll('.choice-btn').forEach((b, i) => {
      b.disabled = true;
      if (choices[i] === challengeCurrent.rhythm) b.classList.add('correct');
      else if (b === btn && !correct)              b.classList.add('wrong');
    });

    // 顯示解析
    const def = RHYTHM_DEFS[challengeCurrent.rhythm];
    challengeResult.innerHTML =
      `<div style="color:${correct ? 'var(--ecg-green)' : 'var(--ecg-red)'};font-weight:700;margin-bottom:0.4rem;">
        ${correct ? '✅ 答對了！' : '✖ 答錯，正確答案是：' + def.name}
      </div>
      <ul class="criteria-list" style="font-size:0.82rem;">
        ${def.info.criteria.map(c => `<li><span class="ci">▶</span> ${c}</li>`).join('')}
      </ul>
      <div class="alert-box" style="margin-top:0.5rem;font-size:0.8rem;">${def.info.action}</div>`;
    challengeResult.style.display = 'block';
    challengeNext.style.display   = 'block';
    challengeNext.textContent      = challengeQueue.length > 0 ? '下一題 →' : '查看成績 →';
    scoreDisplay.textContent       = `得分 ${challengeScore}/${challengeTotal}`;

    // 顯示波形名稱
    rhythmDisplay.textContent = def.name;
    rhythmDisplay.style.color = def.color;
  }

  // ─── 模式切換 ────────────────────────────────────
  function setMode(mode) {
    practiceMode = mode;
    if (mode === 'learn') {
      learnBtn.classList.add('active-mode');
      challengeBtn.classList.remove('active-mode');
      rhythmSelector.style.display = 'flex';
      infoCard.style.display       = 'block';
      challengeArea.style.display  = 'none';
      updateInfoCard(currentRhythm);
    } else {
      challengeBtn.classList.add('active-mode');
      learnBtn.classList.remove('active-mode');
      rhythmSelector.style.display = 'none';
      infoCard.style.display       = 'none';
      challengeArea.style.display  = 'block';
      challengeScore = 0;
      challengeTotal = 0;
      buildChallengeQueue();
      nextChallengeQuestion();
      scoreDisplay.textContent = '得分 0/0';
    }
  }

  // ─── 事件綁定 ────────────────────────────────────
  document.querySelectorAll('.rhythm-btn').forEach(btn => {
    btn.addEventListener('click', () => switchRhythm(btn.dataset.rhythm));
  });

  learnBtn.addEventListener('click', () => setMode('learn'));
  challengeBtn.addEventListener('click', () => setMode('challenge'));

  challengeNext.addEventListener('click', () => {
    if (challengeQueue.length === 0 && challengeAnswered) {
      // 重新開始
      challengeScore = 0;
      challengeTotal = 0;
      buildChallengeQueue();
      scoreDisplay.textContent = '得分 0/0';
    }
    nextChallengeQuestion();
  });

  // ─── 初始化 ─────────────────────────────────────
  switchRhythm('nsr');
  updateInfoCard('nsr');
  startAnimation();
}


// ═══════════════════════════════════════════════
// 啟動與 Service Worker 註冊
// ═══════════════════════════════════════════════
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js')
      .then(reg => console.log('Service Worker 註冊成功，範圍：', reg.scope))
      .catch(err => console.error('Service Worker 註冊失敗：', err));
  });
}

document.addEventListener('DOMContentLoaded', () => {
  initECGBackground();
  initTabs();
  initBasicsTabs();
  initLeadPractice();
  initPhotoGallery();
  initAIUploadAnalysis();
  initPractice();
});
