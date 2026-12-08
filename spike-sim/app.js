/* SPIKE 模擬器：介面與執行流程 */
(function (SP) {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const KEY = 'spike-sim-project-v1';

  const css = document.createElement('style'); css.textContent = SP.iconCss(); document.head.appendChild(css);

  // 吸附距離加大（預設 28px 對 Zelos 的大積木太小：看起來接上了其實沒接）
  Blockly.config.snapRadius = 56; Blockly.config.connectingSnapRadius = 72;
  const ws = Blockly.inject('blockly', {
    toolbox: SP.toolbox, theme: SP.theme, renderer: 'zelos',
    media: 'vendor/blockly/media/',
    zoom: { controls: true, wheel: true, startScale: 0.9, maxScale: 1.6, minScale: 0.5 },
    move: { scrollbars: true, drag: true, wheel: false },
    grid: { spacing: 24, length: 2, colour: '#e3e6ec' },
    trashcan: false,
    ...(SP.toolboxPlugin ? { plugins: { toolbox: SP.toolboxPlugin } } : {}),
  });

  ws.registerToolboxCategoryCallback('PROCEDURE', (w) => Blockly.Procedures.flyoutCategory(w).filter((el) => {
    const t = el.getAttribute && el.getAttribute('type');
    return !['procedures_defreturn', 'procedures_ifreturn', 'procedures_callreturn'].includes(t);
  }));
  ws.registerToolboxCategoryCallback('VARIABLE', (w) => {
    const list = Blockly.Variables.flyoutCategory(w);
    list.push(Blockly.utils.xml.textToDom('<block type="math_change"><value name="DELTA"><shadow type="math_number"><field name="NUM">1</field></shadow></value></block>'));
    return list;
  });
  setTimeout(() => { const tb = ws.getToolbox(); if (tb && tb.getToolboxItems().length) tb.setSelectedItem(tb.getToolboxItems()[0]); }, 0);
  const sim = new SP.Sim($('stage'));

  /* ---------- 訊息欄 ---------- */
  function say(text, err) {
    const el = $('console'), d = document.createElement('div');
    if (err) d.className = 'err'; d.textContent = String(text); el.appendChild(d);
    while (el.childNodes.length > 200) el.removeChild(el.firstChild);
    el.scrollTop = el.scrollHeight;
  }
  $('btn-clearlog').onclick = () => { $('console').textContent = ''; };

  /* ---------- 場地控制 ---------- */
  SP.SCENES.forEach((s) => { const o = document.createElement('option'); o.value = s.id; o.textContent = s.name; $('scene').appendChild(o); });
  $('scene').onchange = () => {
    if (sim.hasCustom() && !confirm('換場地會清掉你放的方塊、色紙和膠帶，確定要換嗎？')) { $('scene').value = sim.scene.id; return; }
    stopProgram(); sim.loadScene($('scene').value); refreshProps(); updateMapBar(); autosave();
  };

  /* ---------- 自訂地圖（上傳 PNG） ----------
     圖片只在瀏覽器本機讀成資料網址（data URL）、畫進場地；不會傳到任何伺服器。
     顏色感測器和反射光感測器讀的是場地底圖的像素：白＝高、黑＝低、灰＝中間。 */
  const L05_START = { x: 24.38, y: 33.34, a: 77 };          // L05 跑道：下直線中段，朝右上沿黑線右緣走（感測器在車頭前 6.5 公分）
  function updateMapBar() {
    const on = sim.scene.id === 'map';
    $('mapbar').hidden = !on;
    if (!on) return;
    const m = SP.map;
    $('maphint').textContent = m ? '起點的 X、Y 以圖片左上角為 0（單位公分）；朝向 0 度＝朝圖片上方，90 度＝朝右。圖片只在這台電腦使用，不會上傳。'
      : '還沒有地圖：按「載入地圖 PNG」選一張黑線白底的圖片，或按「L05 循線跑道」。圖片只在這台電腦使用，不會上傳。';
    $('map-zoom').checked = sim.zoomMap !== false;
    if (m) { $('map-w').value = +m.wcm.toFixed(2); $('map-h').value = +m.hcm.toFixed(2); $('map-sx').value = +m.start.x.toFixed(2); $('map-sy').value = +m.start.y.toFixed(2); $('map-sa').value = +m.start.a.toFixed(1); }
  }
  function loadImage(src) {
    return new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error('這個檔案不是可用的圖片')); im.src = src; });
  }
  // 載入地圖：src 是 data URL；opt 可帶 wcm、hcm、start、zoom
  async function loadMapSrc(src, opt = {}) {
    const im = await loadImage(src);
    stopProgram();
    const wcm = Number(opt.wcm) || Number($('map-w').value) || 53;
    const st = opt.start || { x: Number($('map-sx').value), y: Number($('map-sy').value), a: Number($('map-sa').value) };
    const hcm = opt.hcm || wcm * im.naturalHeight / im.naturalWidth;
    const sx = Number.isFinite(st.x) && st.x >= 0 && st.x <= wcm ? st.x : wcm / 2, sy = Number.isFinite(st.y) && st.y >= 0 && st.y <= hcm ? st.y : hcm / 2;
    $('scene').value = 'map';
    sim.setMap(im, { src, wcm, hcm, start: { x: sx, y: sy, a: Number.isFinite(st.a) ? st.a : 90 }, zoom: opt.zoom });
    refreshProps(); updateMapBar(); autosave();
    return SP.map;
  }
  const readAsDataURL = (blob) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(new Error('讀不到這個檔案')); r.readAsDataURL(blob); });
  $('btn-map-load').onclick = () => $('map-file').click();
  $('map-file').onchange = async (e) => {
    const file = e.target.files[0]; e.target.value = ''; if (!file) return;
    if (sim.hasCustom() && !confirm('換地圖會清掉你放的方塊、色紙和膠帶，確定要換嗎？')) return;
    try {
      const m = await loadMapSrc(await readAsDataURL(file), { hcm: 0 });
      say('已載入地圖：' + file.name + '（' + m.wcm + ' × ' + (+m.hcm.toFixed(1)) + ' 公分）。請確認圖片實際大小與車子起點。');
    } catch (err) { say('無法載入這張圖片：' + err.message, true); }
  };
  $('btn-map-l05').onclick = async () => {
    if (sim.hasCustom() && !confirm('換地圖會清掉你放的方塊、色紙和膠帶，確定要換嗎？')) return;
    try {
      const r = await fetch('assets/maps/L05_track.png'); if (!r.ok) throw new Error('找不到 assets/maps/L05_track.png');
      await loadMapSrc(await readAsDataURL(await r.blob()), { wcm: 53, hcm: 36, start: { ...L05_START } });
      say('已載入 L05 循線跑道（53 × 36 公分，黑線 2 公分）。');
    } catch (err) { say('無法載入 L05 跑道：' + err.message + '（用雙擊 啟動模擬器.bat 開啟才讀得到內建圖；也可以用「載入地圖 PNG」自己選）', true); }
  };
  $('map-w').onchange = () => { const m = SP.map; if (m) $('map-h').value = +(Number($('map-w').value) * m.img.naturalHeight / m.img.naturalWidth).toFixed(2); };
  $('btn-map-apply').onclick = async () => {
    const m = SP.map; if (!m) { say('請先載入地圖 PNG', true); return; }
    if (sim.hasCustom() && !confirm('套用會清掉你放的方塊、色紙和膠帶，確定嗎？')) return;
    const w = Number($('map-w').value), h = Number($('map-h').value);
    if (!(w >= 5 && w <= 300 && h >= 5 && h <= 200)) { say('圖片大小要在 5 到 300（寬）、5 到 200（高）公分之間', true); return; }
    await loadMapSrc(m.src, { wcm: w, hcm: h, start: { x: Number($('map-sx').value), y: Number($('map-sy').value), a: Number($('map-sa').value) } });
    say('已套用：圖片 ' + w + ' × ' + h + ' 公分，起點（' + $('map-sx').value + '，' + $('map-sy').value + '）朝向 ' + $('map-sa').value + ' 度');
  };
  $('map-zoom').onchange = () => { sim.setMapZoom($('map-zoom').checked); autosave(); };
  $('speed').onchange = () => { sim.mul = Number($('speed').value); };
  $('btn-reset').onclick = () => { stopProgram(); sim.resetPose(); };
  /* 清除數據：把累積的讀值全部歸零（不動車子的位置、不停程式、不動積木）。
     LEGO 沒有「一次清全部」的積木，官方是分開的重設積木；這裡把它們一次做完。 */
  function clearData() {
    for (const m of Object.values(sim.mot)) { m.deg = 0; m.rel0 = 0; }          // 馬達：位置、相對位置、共轉圈數
    sim.yawOff = sim.th;                                                          // 偏航角 = 0
    sim.timerOff = sim.simTime;                                                   // 計時器 = 0
    sim.led.fill(0); sim.displayText = ''; sim.matrixRot = 0; sim.matrixBright = 100; sim.powerColor = -1;   // 主機的燈與文字
    sim.distLights = [0, 0, 0, 0];                                                // 距離感測器的燈
    sim.hand.taps = 0; sim.hand.gesture = null;                                   // 輕拍次數、手勢
    sim.clearTrail();                                                             // 行駛軌跡
    $('console').textContent = ''; clearErrors();                                 // 輸出訊息與報錯
  }
  $('btn-cleardata').onclick = clearData;
  $('btn-rotl').onclick = () => sim.rotateBy(-15);
  $('btn-rotr').onclick = () => sim.rotateBy(15);
  $('chk-trail').onchange = (e) => { sim.penOn = e.target.checked; };
  $('chk-cone').onchange = (e) => { sim.showSensors = e.target.checked; };
  $('btn-clear').onclick = () => sim.clearTrail();
  const hand = $('btn-hand');       // 用手按住力感測器
  hand.addEventListener('pointerdown', (e) => { sim.handPress = true; hand.classList.add('down'); hand.setPointerCapture(e.pointerId); });
  const handUp = () => { sim.handPress = false; hand.classList.remove('down'); };
  hand.addEventListener('pointerup', handUp); hand.addEventListener('pointercancel', handUp); hand.addEventListener('lostpointercapture', handUp);

  /* ---------- 布置場地 ---------- */
  let editing = false, tool = 'select', drag = null;
  const stage = $('stage');
  const snap = (v) => ($('chk-snap').checked ? Math.round(v / 5) * 5 : Math.round(v));
  const clampX = (v) => Math.max(0, Math.min(300, v)), clampY = (v) => Math.max(0, Math.min(200, v));
  const HINT = {
    select: '拖曳機器人、方塊或貼紙移動它；點一下可以改大小、刪除',
    box: '在場地上拖曳畫出方塊（機器人推得動）；點一下放一個 10 公分的方塊',
    wall: '在場地上拖曳畫出牆（推不動）',
    patch: '拖曳貼出色紙（顏色感測器看得到）；點一下貼一張 15 公分的色紙',
    tape: '拖曳貼出一條膠帶線（寬 1.9 公分）',
    erase: '點一下要刪除的物件',
  };
  /* ---------- 尺：在場地上拖曳量距離 ---------- */
  let rulerOn = false;
  function setRuler(on) {
    rulerOn = on; sim.ruler = null; sim.showGrid = editing || on;
    $('btn-ruler').setAttribute('aria-pressed', on ? 'true' : 'false'); stage.classList.toggle('editing', on || (editing && tool !== 'select'));
    if (on && editing) setEditing(false);
    $('hintline').textContent = on ? '尺：按住拖曳量距離（每格 10 公分）' : editing ? HINT[tool] : '拖曳機器人或方塊可以移動它們';
  }
  $('btn-ruler').onclick = () => setRuler(!rulerOn);
  function setEditing(on) {
    if (on && rulerOn) setRuler(false);
    editing = on; sim.editing = on; sim.showGrid = on || rulerOn;
    $('editbar').hidden = !on; $('btn-edit').setAttribute('aria-pressed', on ? 'true' : 'false');
    stage.classList.toggle('editing', on && tool !== 'select');
    if (!on) { sim.selected = null; sim.preview = null; }
    $('hintline').textContent = on ? HINT[tool] : '拖曳機器人或方塊可以移動它們';
    refreshProps();
  }
  $('btn-edit').onclick = () => setEditing(!editing);
  document.querySelectorAll('.tool').forEach((b) => { b.onclick = () => {
    tool = b.dataset.tool; document.querySelectorAll('.tool').forEach((x) => x.classList.toggle('on', x === b));
    stage.classList.toggle('editing', editing && tool !== 'select'); $('hintline').textContent = HINT[tool]; sim.preview = null;
  }; });
  $('btn-setstart').onclick = () => { sim.setStartFromPose(); $('hintline').textContent = '已把機器人現在的位置當成起點（按「重設位置」會回到這裡）'; autosave(); };
  $('btn-clearcustom').onclick = () => { if (!sim.hasCustom() || confirm('要清掉你放的所有方塊、色紙和膠帶嗎？')) { sim.clearCustom(); refreshProps(); autosave(); } };

  function selectedKind() {
    const it = sim.selected; if (!it) return null;
    return it.k === 'line' ? 'line' : it.k === 'patch' ? 'patch' : 'rect';
  }
  function refreshProps() {
    const it = sim.selected, kind = selectedKind();
    $('props').hidden = !editing || !it;
    if (!editing || !it) return;
    $('props-title').textContent = kind === 'line' ? '膠帶線' : kind === 'patch' ? '色紙' : (it.user && it.kind === 'wall') || (!it.push && !it.user) ? '牆／固定物件' : '方塊';
    // 用 visibility 藏：不同物件的屬性列高度一樣，場地不會跳動
    $('prop-w').parentElement.style.visibility = $('prop-h').parentElement.style.visibility = kind === 'line' ? 'hidden' : '';
    $('prop-push-wrap').style.visibility = kind !== 'rect' ? 'hidden' : '';
    if (kind !== 'line') { $('prop-w').value = Math.round(it.w); $('prop-h').value = Math.round(it.h); }
    if (kind === 'rect') $('prop-push').checked = !!it.push;
    $('prop-del').disabled = kind === 'rect' && !it.user;
  }
  const applySize = () => {
    const it = sim.selected; if (!it || it.k === 'line') return;
    const w = Math.max(2, Math.min(300, Number($('prop-w').value) || it.w)), h = Math.max(2, Math.min(200, Number($('prop-h').value) || it.h));
    const ox0 = it.x, oy0 = it.y, w0 = it.w, h0 = it.h;
    it.w = w; it.h = h; if (it.x + w > 300) it.x = 300 - w; if (it.y + h > 200) it.y = 200 - h;
    if (it.k !== 'patch' && sim.overlapsRobot(it)) { it.x = ox0; it.y = oy0; it.w = w0; it.h = h0; refreshProps(); $('hintline').textContent = '這個大小會壓到機器人，已還原'; return; }
    if (it.k === 'patch') sim.redrawBg(); else { it.ox = it.x; it.oy = it.y; }
    autosave();
  };
  $('prop-w').onchange = applySize; $('prop-h').onchange = applySize;
  $('prop-push').onchange = () => { const it = sim.selected; if (it && selectedKind() === 'rect') { it.push = $('prop-push').checked; it.fill = it.push ? '#c9a26b' : '#4b4f57'; if (it.user) it.kind = it.push ? 'box' : 'wall'; autosave(); } };
  const deleteSelected = () => { const it = sim.selected; if (!it || (it.ox !== undefined && !it.user)) return; sim.removeItem(it); refreshProps(); autosave(); };
  $('prop-del').onclick = deleteSelected;
  document.addEventListener('keydown', (e) => {
    if (!editing || !sim.selected) return;
    if ((e.key === 'Delete' || e.key === 'Backspace') && !/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) { e.preventDefault(); deleteSelected(); }
  });

  stage.addEventListener('pointerdown', (ev) => {
    const [cx, cy] = sim.toCm(ev);
    if (rulerOn) { const x = clampX(cx), y = clampY(cy); sim.ruler = { x1: x, y1: y, x2: x, y2: y }; drag = { mode: 'ruler' }; stage.setPointerCapture(ev.pointerId); return; }
    if (editing && ['box', 'wall', 'patch', 'tape'].includes(tool)) {
      drag = { mode: 'draw', x0: snap(clampX(cx)), y0: snap(clampY(cy)), x1: cx, y1: cy };
      stage.setPointerCapture(ev.pointerId); updatePreview(cx, cy); return;
    }
    const hit = sim.hitItem(cx, cy, editing && tool === 'erase');
    if (editing && tool === 'erase') {
      if (hit && (hit.type === 'floor' || (hit.type === 'rect' && hit.item.user))) { sim.removeItem(hit.item); refreshProps(); autosave(); }
      return;
    }
    if (!hit) { if (editing) { sim.selected = null; refreshProps(); } return; }
    if (hit.type === 'floor' && !editing) return;       // 沒在布置時不能拖貼紙
    if (hit.type !== 'robot' && editing) { sim.selected = hit.item; refreshProps(); } else if (editing) { sim.selected = null; refreshProps(); }
    drag = { mode: 'move', hit, last: [cx, cy] }; stage.setPointerCapture(ev.pointerId); stage.classList.add('drag');
  });
  function updatePreview(cx, cy) {
    const d = drag, x0 = d.x0, y0 = d.y0, x1 = snap(clampX(cx)), y1 = snap(clampY(cy));
    const col = $('paint-color').value;
    if (tool === 'tape') sim.preview = { k: 'line', x1: x0, y1: y0, x2: x1, y2: y1, w: 1.9, color: col };
    else {
      const x = Math.min(x0, x1), y = Math.min(y0, y1), w = Math.abs(x1 - x0), h = Math.abs(y1 - y0);
      sim.preview = tool === 'patch' ? { k: 'patch', x, y, w: Math.max(w, 1), h: Math.max(h, 1), color: col }
        : { x, y, w: Math.max(w, 1), h: Math.max(h, 1), fill: tool === 'wall' ? '#4b4f57' : '#c9a26b' };
    }
    d.x1 = x1; d.y1 = y1;
  }
  stage.addEventListener('pointermove', (ev) => {
    if (!drag) return;
    const [cx, cy] = sim.toCm(ev);
    if (drag.mode === 'draw') { updatePreview(cx, cy); return; }
    if (drag.mode === 'ruler') { if (sim.ruler) { sim.ruler.x2 = clampX(cx); sim.ruler.y2 = clampY(cy); } return; }
    const h = drag.hit;
    if (h.type === 'robot') sim.dragRobotTo(cx, cy);
    else if (h.type === 'rect') {
      const r = h.item, nx = Math.max(0, Math.min(300 - r.w, cx - h.dx)), ny = Math.max(0, Math.min(200 - r.h, cy - h.dy));
      if (!sim.overlapsRobot({ x: nx, y: ny, w: r.w, h: r.h })) { r.x = nx; r.y = ny; if (!running) { r.ox = r.x; r.oy = r.y; } }
    } else if (h.type === 'floor') { sim.moveFloor(h.item, cx - drag.last[0], cy - drag.last[1]); drag.last = [cx, cy]; }
  });
  const endDrag = () => {
    if (drag && drag.mode === 'draw' && sim.preview) {
      const p = sim.preview; sim.preview = null; let it = null;
      if (tool === 'tape') { if (Math.hypot(p.x2 - p.x1, p.y2 - p.y1) >= 3) it = sim.addFloor({ k: 'line', x1: p.x1, y1: p.y1, x2: p.x2, y2: p.y2, w: 1.9, color: p.color }); }
      else {
        let { x, y, w, h } = p; const def = tool === 'patch' ? 15 : 10;
        if (w < 3 || h < 3) { w = def; h = def; x = clampX(drag.x0 - w / 2); y = clampY(drag.y0 - h / 2); }
        x = Math.max(0, Math.min(300 - w, x)); y = Math.max(0, Math.min(200 - h, y));
        if (tool !== 'patch' && sim.overlapsRobot({ x, y, w, h })) { $('hintline').textContent = '這裡有機器人，不能把方塊或牆放在機器人身上（先把機器人拖走）'; drag = null; stage.classList.remove('drag'); return; }
        it = tool === 'patch' ? sim.addFloor({ k: 'patch', x, y, w, h, color: p.color }) : sim.addRect(tool === 'wall' ? 'wall' : 'box', x, y, w, h);
      }
      if (it) { sim.selected = it; refreshProps(); autosave(); }
    } else if (drag && drag.mode === 'move') autosave();
    drag = null; stage.classList.remove('drag');
  };
  stage.addEventListener('pointerup', endDrag); stage.addEventListener('pointercancel', endDrag);

  /* ---------- 場地／3D 分頁、全螢幕 ---------- */
  let view = '2d';
  function showView(v) {
    view = v;
    $('vt-2d').classList.toggle('on', v === '2d'); $('vt-3d').classList.toggle('on', v === '3d');
    $('wrap2d').hidden = v !== '2d'; $('wrap3d').hidden = v !== '3d'; $('stagebar2d').hidden = v !== '2d';
    $('btn-edit').hidden = $('btn-ruler').hidden = v !== '2d'; if (v !== '2d' && rulerOn) setRuler(false);
    if (v !== '2d') { $('editbar').hidden = true; } else $('editbar').hidden = !editing;
    if (v === '3d') start3d(); else if (SP.car3d) SP.car3d.stop();
  }
  function start3d() {
    const note = $('v3note');
    const go = () => { SP.car3d.start($('three-host')); note.textContent = '這是簡化的小車模型（輪子直徑 5.6 公分、兩輪相距 11.2 公分），和真的積木車長得不完全一樣。程式跑起來輪子會跟著轉。'; };
    if (SP.car3d) { go(); return; }
    note.textContent = '正在載入 3D 模組…';
    const t = setTimeout(() => { if (!SP.car3d) note.textContent = location.protocol === 'file:' ? '3D 預覽需要用網址開啟：瀏覽器不允許「雙擊檔案開啟」載入 3D 模組。請改用線上網址，或雙擊資料夾裡的「啟動模擬器」。' : '3D 模組載入失敗（請確認是用網址開啟，而且旁邊的 vendor 資料夾還在）。'; }, location.protocol === 'file:' ? 1500 : 12000);
    document.addEventListener('car3d-ready', () => { clearTimeout(t); if (view === '3d') go(); }, { once: true });
  }
  $('vt-2d').onclick = () => showView('2d'); $('vt-3d').onclick = () => showView('3d');
  document.querySelectorAll('.v3bar [data-view]').forEach((b) => { b.onclick = () => SP.car3d && SP.car3d.setView(b.dataset.view); });
  document.querySelectorAll('.v3bar [data-cam]').forEach((b) => { b.onclick = () => {
    if (!SP.car3d) return; SP.car3d.setMode(b.dataset.cam);
    document.querySelectorAll('.v3bar [data-cam]').forEach((x) => x.classList.toggle('camon', x === b));
  }; });
  $('btn-fs').onclick = async () => {
    try { if (document.fullscreenElement) await document.exitFullscreen(); else await $('stage-card').requestFullscreen(); }
    catch (e) { $('hintline').textContent = '這個瀏覽器不允許全螢幕：' + e.message; }
  };
  document.addEventListener('fullscreenchange', () => { $('btn-fs').textContent = document.fullscreenElement ? '離開全螢幕' : '全螢幕'; });
  $('fs-run').onclick = () => $('btn-run').click(); $('fs-stop').onclick = () => $('btn-stop').click();

  /* ---------- 主機與埠 ---------- */
  const DEV = [['none', '（未連接）'], ['motor', '馬達'], ['color', '顏色感測器'], ['distance', '距離感測器'], ['force', '力感測器']];
  const portEl = {};
  function buildPort(p, side) {
    const row = document.createElement('div'); row.className = 'port';
    const badge = document.createElement('div'); badge.className = 'pbadge'; badge.textContent = p;
    const info = document.createElement('div'); info.className = 'pinfo';
    const val = document.createElement('div'); val.className = 'pval';
    const sel = document.createElement('select');
    DEV.forEach(([v, t]) => { const o = document.createElement('option'); o.value = v; o.textContent = t; sel.appendChild(o); });
    sel.value = sim.ports[p]; sel.onchange = () => { sim.ports[p] = sel.value; autosave(); };
    portEl[p + 'sel'] = sel; info.append(sel, val);
    portEl[p] = val; row.append(badge, info);
    $(side).appendChild(row);
  }
  ['A', 'C', 'E'].forEach((p) => buildPort(p, 'ports-left'));
  ['B', 'D', 'F'].forEach((p) => buildPort(p, 'ports-right'));
  { const probe = new Image(); probe.onerror = () => document.querySelector('.hubtop') && document.querySelector('.hubtop').classList.add('noimg'); probe.src = 'assets/parts/render/hub-top.png'; }   // 沒有官方主機圖時改用簡單外框
  const cells = []; for (let i = 0; i < 25; i++) { const c = document.createElement('i'); $('matrix').appendChild(c); cells.push(c); }
  const POWER_CSS = { 0: '#222', 1: '#ff2bd0', 2: '#8a2be2', 3: '#2a62ff', 4: '#40c0ff', 5: '#20e0c0', 6: '#22c55e', 7: '#ffd400', 8: '#ff8c1a', 9: '#ff2d2d', 10: '#fff' };
  const CN = { black: '黑色', white: '白色', red: '紅色', yellow: '黃色', green: '綠色', blue: '藍色', none: '無' };
  function refreshHub() {
    const posTxt = (m) => '位置 ' + (((Math.round(m.deg) % 360) + 360) % 360) + '°（共轉 ' + (m.deg / 360).toFixed(1) + ' 圈）';
    for (const p of 'ABCDEF') {
      const t = sim.ports[p];
      portEl[p].textContent = t === 'motor' ? posTxt(sim.mot[p]) : t === 'color' ? CN[sim.color()] + '／反射光 ' + sim.light() + '%'
        : t === 'distance' ? sim.distance() + ' 公分' : t === 'force' ? (sim.pressed() ? '被按下' : '未按下') : '';
    }
    const r = sim.matrixRot;
    for (let cy = 0; cy < 5; cy++) for (let cx = 0; cx < 5; cx++) {
      const [sx, sy] = r === 0 ? [cx, cy] : r === 1 ? [cy, 4 - cx] : r === 2 ? [4 - cx, 4 - cy] : [4 - cy, cx];
      const b = sim.led[sy * 5 + sx];
      const c = cells[cy * 5 + cx];
      if (b) { c.style.background = `rgba(255,${205 + Math.round(b * 0.3)},${140 + Math.round(b * 0.6)},${(0.35 + b * 0.0065).toFixed(2)})`; c.style.boxShadow = b > 30 ? '0 0 7px rgba(255,200,120,.85)' : 'none'; }
      else { c.style.background = ''; c.style.boxShadow = ''; }
    }
    $('hub-power').style.borderColor = POWER_CSS[sim.powerColor] || '#22c55e'; $('hub-power').style.boxShadow = '0 0 8px ' + (POWER_CSS[sim.powerColor] || '#22c55e');
    $('hub-text').textContent = sim.displayText || ' ';
    $('val-yaw').textContent = '轉向角度 ' + sim.yaw() + '°';
    $('val-timer').textContent = '計時器 ' + sim.timer().toFixed(1) + ' 秒';
    $('fs-info').textContent = '計時器 ' + sim.timer().toFixed(1) + ' 秒　轉向角度 ' + sim.yaw() + '°　距離 ' + (sim.ports.D === 'distance' ? sim.distance() + ' 公分' : '—');
  }
  setInterval(refreshHub, 100);
  for (const side of ['left', 'right']) {      // 主機的左右按鈕：按住就是按下
    const el = $('btn-hub-' + side);
    el.addEventListener('pointerdown', (e) => { sim.buttons[side] = performance.now(); el.setPointerCapture(e.pointerId); el.classList.add('down'); });
    const up = () => { sim.buttons[side] = 0; el.classList.remove('down'); };
    el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up); el.addEventListener('lostpointercapture', up);
  }

  /* ---------- 執行 ---------- */
  let lastBlock = null;
  const api = SP.createApi(sim, { hl: (id) => { lastBlock = id; ws.highlightBlock(id); }, say });
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  let running = false;
  function setRunning(r) { running = r; $('btn-run').hidden = r; $('btn-stop').hidden = !r; $('fs-run').hidden = r; $('fs-stop').hidden = !r; }
  function resetHubState() {      // 程式一開始：回到官方預設值
    api.resetRun(); sim.yawOff = sim.th; sim.timerOff = sim.simTime; sim.lastMoveT = sim.simTime;
    sim.speedPct = 50; sim.motorSpeed = { A: 75, B: 75, C: 75, D: 75, E: 75, F: 75 }; sim.cmPerRot = 17.5;
    for (const m of Object.values(sim.mot)) m.rel0 = m.deg;      // 相對位置：程式開始後轉了幾度
    sim.matrixBright = 100; sim.matrixRot = 0; sim.powerColor = -1; sim.led.fill(0); sim.displayText = '';
  }
  async function runProgram() {
    if (running) return;
    clearErrors(); $('console').textContent = '';
    ws.getAllBlocks(false).forEach((b) => b.setWarningText(null));
    if (mode === 'python') return runPython();
    const found = lint();
    found.forEach(addError);
    if (found.some((x) => x.level === 'error')) { showTab('err'); return; }
    let gen;
    try { gen = SP.generate(ws); } catch (e) { addError({ level: 'error', msg: '積木轉換失敗：' + e.message }); showTab('err'); return; }
    setRunning(true); lastBlock = null;
    resetHubState();
    try { await new AsyncFunction('__api', gen.code)(api); }
    catch (e) {
      if (e !== SP.STOP) {
        const msg = e && e.message ? e.message : String(e);
        addError({ level: 'error', msg, blockId: lastBlock }); showTab('err');
        const b = lastBlock && ws.getBlockById(lastBlock); if (b) b.setWarningText(msg);
      }
    }
    sim.stopAll(); ws.highlightBlock(null); setRunning(false);
  }
  async function runPython() {
    const code = $('py-src').value;
    if (!code.trim()) { addError({ level: 'error', msg: 'Python 程式是空的。可以按「從積木重新產生」，或直接輸入程式。' }); showTab('err'); return; }
    setRunning(true); markPyLine(null);
    resetHubState();
    try {
      const r = await SP.py.run(code, api, sim, { say, warn: (m, line) => { addError({ level: 'warn', msg: m, line }); }, status: (t) => { $('py-status').textContent = t; } });
      if (r.error) {
        addError({ level: 'error', msg: r.error.message, line: r.error.line, raw: r.error.raw }); showTab('err');
        if (r.error.line) markPyLine(r.error.line);
      }
    } catch (e) { addError({ level: 'error', msg: String(e && e.message ? e.message : e) }); showTab('err'); $('py-status').textContent = ''; }
    sim.stopAll(); setRunning(false);
  }
  function stopProgram() { if (running) { SP.py.stop(); sim.abort(); } }
  $('btn-run').onclick = runProgram;
  $('btn-stop').onclick = stopProgram;

  /* ---------- 機器人設定 ---------- */
  function readSettings() {
    return { wheel: Number($('set-wheel').value), track: Number($('set-track').value), yaw: Number($('set-yaw').value), real: $('set-real').checked };
  }
  function applySettings(st) {
    if (st.wheel) $('set-wheel').value = st.wheel; if (st.track) $('set-track').value = st.track;
    if (st.yaw) $('set-yaw').value = st.yaw; $('set-real').checked = !!st.real;
    const r = readSettings();
    sim.wheelD = Math.max(2, Math.min(12, r.wheel / 10 || 5.6)); sim.track = Math.max(6, Math.min(25, r.track / 10 || 11.2));
    sim.yawSign = r.yaw === -1 ? -1 : 1; SP.yawSign = sim.yawSign; sim.real = r.real; sim.rollError();
    autosave();
  }
  ['set-wheel', 'set-track', 'set-yaw', 'set-real'].forEach((id) => { $(id).onchange = () => applySettings(readSettings()); });

  /* ---------- 報錯台 ---------- */
  const errs = [];
  const SENSOR_TYPE = {
    sp_color_is: 'color', sp_color: 'color', sp_reflect_is: 'color', sp_light: 'color', sp_when_color: 'color',
    sp_dist: 'distance', sp_dist_is: 'distance', sp_dist_less: 'distance', sp_when_dist: 'distance', sp_dist_light: 'distance',
    sp_force: 'force', sp_pressed_is: 'force', sp_force_val: 'force', sp_when_force: 'force',
  };
  const MOTOR_TYPES = new Set(['sp_motor_run', 'sp_motor_goto', 'sp_motor_start', 'sp_motor_stop', 'sp_motor_speed_set', 'sp_motor_pos', 'sp_motor_speed', 'sp_motor_relpos', 'sp_motor_setrel', 'sp_motor_turn']);
  const SENSOR_NAME = { color: '顏色感測器', distance: '距離感測器', force: '力感測器' };
  const DEVNAME = { motor: '馬達', ...SENSOR_NAME };
  const isHat = (b) => b.type === 'sp_start' || b.type.startsWith('sp_when_');
  function showTab(t) {
    $('tab-out').classList.toggle('on', t === 'out'); $('tab-err').classList.toggle('on', t === 'err');
    $('console').hidden = t !== 'out'; $('errors').hidden = t !== 'err';
  }
  $('tab-out').onclick = () => showTab('out'); $('tab-err').onclick = () => showTab('err');
  function clearErrors() { errs.length = 0; renderErrors(); }
  function addError(e) { e.time = new Date().toLocaleTimeString('zh-TW', { hour12: false }); errs.push(e); renderErrors(); }
  function goto(e) {
    if (e.blockId) {
      const b = ws.getBlockById(e.blockId); if (!b) return;
      if (mode !== 'blocks') setMode('blocks');
      ws.centerOnBlock(e.blockId); b.select();
    } else if (e.line) { if (mode !== 'python') setMode('python'); markPyLine(e.line, true); }
  }
  function renderErrors() {
    const box = $('errors'); box.textContent = '';
    errs.forEach((e) => {
      const r = document.createElement('div'); r.className = 'erow ' + e.level + (e.blockId || e.line ? ' link' : '');
      const lv = document.createElement('span'); lv.className = 'lv'; lv.textContent = e.level === 'error' ? '!' : '?';
      const tx = document.createElement('span'); tx.textContent = e.msg;
      const tm = document.createElement('span'); tm.className = 'tm'; tm.textContent = e.time;
      r.append(lv, tx, tm);
      if (e.blockId || e.line) {
        const w = document.createElement('span'); w.className = 'where'; w.textContent = e.line ? '第 ' + e.line + ' 行' : '到積木'; r.append(w);
        r.onclick = () => goto(e);
      }
      if (e.raw) r.title = e.raw;
      box.appendChild(r);
    });
    const n = errs.filter((e) => e.level === 'error').length + errs.filter((e) => e.level === 'warn').length;
    $('err-badge').hidden = !n; $('err-badge').textContent = n;
    box.scrollTop = box.scrollHeight;
  }
  function lint() {
    const out = [], tops = ws.getTopBlocks(true), hats = tops.filter(isHat);
    if (!hats.length) out.push({ level: 'error', msg: '沒有「事件」積木：請放一個「當程式開始」，再把動作積木接在它下面。' });
    hats.forEach((h) => { if (!h.getNextBlock()) out.push({ level: 'warn', msg: '「' + h.toString().trim() + '」下面沒有接任何積木。', blockId: h.id }); });
    tops.forEach((b) => { if (!isHat(b) && b.type !== 'procedures_defnoreturn' && !b.isShadow()) out.push({ level: 'warn', msg: '這個積木沒有接在事件積木下面，不會被執行。', blockId: b.id }); });
    ws.getAllBlocks(false).forEach((b) => {
      const need = SENSOR_TYPE[b.type], p = need && b.getFieldValue('PORT');
      if (MOTOR_TYPES.has(b.type) && sim.ports[b.getFieldValue('PORT')] !== 'motor') out.push({ level: 'error', msg: '埠 ' + b.getFieldValue('PORT') + (sim.ports[b.getFieldValue('PORT')] === 'none' ? ' 沒有接馬達' : ' 接的是' + DEVNAME[sim.ports[b.getFieldValue('PORT')]] + '，不是馬達') + '（請到「元件模擬」的接口或「主機與裝置」設定）。', blockId: b.id });
      if (need && sim.ports[p] !== need) out.push({ level: 'error', msg: '埠 ' + p + (sim.ports[p] === 'none' ? ' 沒有連接' + SENSOR_NAME[need] : ' 接的是' + DEVNAME[sim.ports[p]] + '，不是' + SENSOR_NAME[need]) + '（請到「元件模擬」的接口或「主機與裝置」設定）。', blockId: b.id });
      b.inputList.forEach((inp) => {
        const c = inp.connection;
        if (inp.type === 1 && c && !c.targetBlock() && c.getCheck() && c.getCheck().includes('Boolean')) out.push({ level: 'warn', msg: '缺少條件：這個積木的「條件」是空的。', blockId: b.id });
      });
    });
    return out;
  }

  /* ---------- 積木／Python 切換 ---------- */
  let mode = 'blocks', pyDirty = false;
  const pySrc = $('py-src');
  function updateGutter() {
    const n = pySrc.value.split('\n').length, g = $('py-gutter');
    while (g.childNodes.length < n) g.appendChild(document.createElement('div'));
    while (g.childNodes.length > n) g.removeChild(g.lastChild);
    g.childNodes.forEach((d, i) => { d.textContent = i + 1; });
    g.scrollTop = pySrc.scrollTop;
  }
  function markPyLine(line, focus) {
    updateGutter();
    $('py-gutter').childNodes.forEach((d, i) => d.classList.toggle('err', line === i + 1));
    if (line && focus) {
      const lines = pySrc.value.split('\n'); let pos = 0;
      for (let i = 0; i < line - 1; i++) pos += lines[i].length + 1;
      pySrc.focus(); pySrc.setSelectionRange(pos, pos + (lines[line - 1] || '').length);
      pySrc.scrollTop = Math.max(0, (line - 4) * 22.4); $('py-gutter').scrollTop = pySrc.scrollTop;
    }
  }
  function regenPython() {
    try {
      pySrc.value = SP.generatePython(ws, { wheel: +sim.wheelD.toFixed(2), track: +sim.track.toFixed(2) }).code;
      pyDirty = false; $('py-note').textContent = '已由積木產生'; markPyLine(null);
    } catch (e) { addError({ level: 'error', msg: '產生 Python 失敗：' + e.message }); showTab('err'); }
    autosave();
  }
  function setMode(m) {
    mode = m;
    document.querySelectorAll('#mode-seg button').forEach((b) => b.classList.toggle('on', b.dataset.mode === m));
    $('pyview').hidden = m !== 'python';
    if (m === 'python') { if (!pyDirty) regenPython(); updateGutter(); SP.py.ensure((t) => { $('py-status').textContent = t; }).catch(() => { $('py-status').textContent = '尚未載入 Python 執行環境（請確認是用網址開啟，而且旁邊的 vendor 資料夾還在）'; }); }
    else { Blockly.svgResize(ws); if (pyDirty) $('py-note').textContent = ''; }
    autosave();
  }
  document.querySelectorAll('#mode-seg button').forEach((b) => { b.onclick = () => { if (running) return; setMode(b.dataset.mode); }; });
  $('py-regen').onclick = () => {
    if (pyDirty && !confirm('重新產生會覆蓋你在 Python 裡改的內容，確定嗎？')) return;
    regenPython();
  };
  $('py-copy').onclick = async () => { try { await navigator.clipboard.writeText(pySrc.value); $('py-note').textContent = '已複製'; } catch (e) { pySrc.select(); $('py-note').textContent = '請按 Ctrl+C 複製'; } };
  pySrc.addEventListener('input', () => { pyDirty = true; $('py-note').textContent = '已手動修改（不會變回積木）'; updateGutter(); autosave(); });
  pySrc.addEventListener('scroll', () => { $('py-gutter').scrollTop = pySrc.scrollTop; });
  pySrc.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') { e.preventDefault(); const s = pySrc.selectionStart; pySrc.setRangeText('    ', s, pySrc.selectionEnd, 'end'); pySrc.dispatchEvent(new Event('input')); }
  });

  /* ---------- 儲存／開啟 ---------- */
  function snapshot() {
    return { app: 'spike-sim', v: 1, name: $('proj-name').value, ports: sim.ports, scene: $('scene').value, map: SP.map ? { src: SP.map.src, wcm: SP.map.wcm, hcm: SP.map.hcm, start: SP.map.start, zoom: sim.zoomMap !== false } : undefined, settings: readSettings(), field: sim.exportField(), mode, py: pySrc.value, pyDirty, workspace: Blockly.serialization.workspaces.save(ws) };
  }
  function restore(d) {
    if (SP.lesson && SP.lesson.active() && !SP.lesson.starting) SP.lesson.exit();
    stopProgram(); ws.clear();
    if (d.workspace) Blockly.serialization.workspaces.load(d.workspace, ws);
    $('proj-name').value = d.name || '未命名專案';
    Object.assign(sim.ports, { A: 'motor', B: 'motor', C: 'color', D: 'distance', E: 'force', F: 'none' });
    if (d.ports) for (const p of 'ABCDEF') if (d.ports[p]) sim.ports[p] = d.ports[p];
    for (const p of 'ABCDEF') portEl[p + 'sel'].value = sim.ports[p];
    applySettings(d.settings || {});
    pySrc.value = d.py || ''; pyDirty = !!d.pyDirty && !!d.py; clearErrors(); showTab('out');
    setMode(d.mode === 'python' ? 'python' : 'blocks');
    if (d.scene === 'map' && d.map && d.map.src) {       // 自訂地圖：圖片要先載入，載好才放回場地上的東西
      $('scene').value = 'map'; sim.loadScene('map'); updateMapBar();
      loadMapSrc(d.map.src, { wcm: d.map.wcm, hcm: d.map.hcm, start: d.map.start, zoom: d.map.zoom }).then(() => { if (d.field) sim.importField(d.field); refreshProps(); }).catch(() => say('這個專案的地圖圖片讀不出來', true));
      return;
    }
    if (d.scene && SP.SCENES.some((s) => s.id === d.scene)) { $('scene').value = d.scene; sim.loadScene(d.scene); }
    if (d.field) sim.importField(d.field);
    refreshProps(); updateMapBar();
  }
  let saveT = 0;
  function autosave() { clearTimeout(saveT); saveT = setTimeout(() => { try { localStorage.setItem(KEY, JSON.stringify(snapshot())); } catch (e) { /* 無痕模式等 */ } }, 400); }
  ws.addChangeListener((e) => { if (!e.isUiEvent) autosave(); });
  // 沒接在事件積木下面的積木變半透明：一眼看得出「沒接上」，不用等按執行才在報錯台看到
  let looseT = 0;
  function markLoose() {
    if (ws.isDragging()) { clearTimeout(looseT); looseT = setTimeout(markLoose, 150); return; }
    document.querySelectorAll('#blockly .sp-loose').forEach((el) => el.classList.remove('sp-loose'));
    ws.getTopBlocks(false).forEach((b) => { if (!isHat(b) && b.type !== 'procedures_defnoreturn' && !b.isShadow()) { const r = b.getSvgRoot(); if (r) r.classList.add('sp-loose'); } });
  }
  ws.addChangeListener((e) => { if (e.type === Blockly.Events.BLOCK_MOVE || e.type === Blockly.Events.BLOCK_CREATE || e.type === Blockly.Events.BLOCK_DELETE || e.type === Blockly.Events.FINISHED_LOADING || e.type === Blockly.Events.BLOCK_DRAG) { clearTimeout(looseT); looseT = setTimeout(markLoose, 30); } });
  $('proj-name').oninput = autosave; $('scene').addEventListener('change', autosave);

  $('btn-save').onclick = () => {
    const blob = new Blob([JSON.stringify(snapshot(), null, 1)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
    a.download = ($('proj-name').value || '專案') + '.spike.json'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  $('btn-open').onclick = () => $('file-open').click();
  $('file-open').onchange = async (e) => {
    const file = e.target.files[0]; e.target.value = ''; if (!file) return;
    try { restore(JSON.parse(await file.text())); say('已開啟：' + file.name); } catch (err) { say('無法開啟這個檔案：' + err.message, true); }
  };
  $('btn-new').onclick = () => { if (confirm('要建立新專案嗎？目前未儲存的內容會消失。')) restore({ workspace: DEFAULT, name: '未命名專案' }); };
  $('btn-help').onclick = () => $('help').showModal();

  const nb = (x) => ({ shadow: { type: 'math_number', fields: { NUM: x } } });
  const DEFAULT = { blocks: { languageVersion: 0, blocks: [{ type: 'sp_start', x: 40, y: 40, next: { block: {
    type: 'controls_repeat_ext', inputs: { TIMES: nb(4), DO: { block: {
      type: 'sp_move', fields: { DIR: '1', UNIT: 'cm' }, inputs: { N: nb(40) }, next: { block: {
        type: 'sp_turn', fields: { DIR: '1' }, inputs: { DEG: nb(90) } } } } } } } } }] } };

  /* ---------- 首頁與範例 ---------- */
  const eq = (type, fields, inputs, next) => ({ type, ...(fields ? { fields } : {}), ...(inputs ? { inputs } : {}), ...(next ? { next: { block: next } } : {}) });
  const ife = (inputs) => ({ ...eq('controls_if', null, inputs), extraState: { hasElse: true } });
  const SAMPLES = [
    { name: 'Python：前進再後退', desc: '用 move_for_degrees 前進 40 公分、再後退 40 公分（負的度數代表反方向）。', scene: 'blank', color: '#3d4357', py: [
      'from hub import port', 'import runloop, motor_pair', '', '# 輪子轉一圈大約走 17.6 公分', 'def degrees_for_distance(cm):', '    return int(cm / 17.6 * 360)', '',
      'async def main():', '    motor_pair.pair(motor_pair.PAIR_1, port.A, port.B)',
      '    await motor_pair.move_for_degrees(motor_pair.PAIR_1, degrees_for_distance(40), 0)',
      '    await motor_pair.move_for_degrees(motor_pair.PAIR_1, degrees_for_distance(-40), 0)', '', 'runloop.run(main())', ''].join('\n') },
    { name: 'Python：循線（比例控制）', desc: '偏離黑線邊緣多少，就轉向修正多少。場地選「循線」，顏色感測器接 C。', scene: 'line', color: '#3d4357', py: [
      'from hub import port', 'import runloop, motor_pair, color_sensor', '',
      'async def main():', '    motor_pair.pair(motor_pair.PAIR_1, port.A, port.B)', '    while True:',
      '        # 黑線邊緣的反射光大約是 50', '        error = 50 - color_sensor.reflection(port.C)',
      '        motor_pair.move(motor_pair.PAIR_1, int(error * 0.5), velocity=300)', '', 'runloop.run(main())', ''].join('\n') },
    { name: 'Python：陀螺儀直走', desc: '用轉向角度修正方向。執行中拖曳或旋轉機器人，看它能不能自己轉回來。', scene: 'blank', color: '#3d4357', py: [
      'from hub import port, motion_sensor', 'import runloop, motor_pair', '',
      'async def main():', '    motor_pair.pair(motor_pair.PAIR_1, port.A, port.B)', '    motion_sensor.reset_yaw(0)', '    while True:',
      '        # tilt_angles()[0] 是轉向角度（單位 0.1 度，逆時針為正）', '        correction = int(motion_sensor.tilt_angles()[0] * 0.2)',
      '        motor_pair.move(motor_pair.PAIR_1, correction, velocity=200)', '', 'runloop.run(main())', ''].join('\n') },
  ];
  function tile(parent, title, desc, color, glyph, fn) {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'tile';
    b.innerHTML = '<div class="dot"></div><b></b><span></span>';
    b.querySelector('.dot').style.background = color; b.querySelector('.dot').textContent = glyph;
    b.querySelector('b').textContent = title; b.querySelector('span').textContent = desc;
    b.onclick = () => { fn(); $('home').hidden = true; Blockly.svgResize(ws); }; parent.appendChild(b);
  }
  function buildHome(saved) {
    $('tiles-start').textContent = ''; $('tiles-sample').textContent = ''; $('tiles-lesson').textContent = '';
    ((SP.lessons) || []).forEach((l) => tile($('tiles-lesson'), l.title, l.desc, l.color, l.glyph, () => SP.lesson.start(l.id)));
    tile($('tiles-start'), '新專案', '從空白開始，只有「當程式開始」。', '#4c97ff', '+', () => restore({ workspace: { blocks: { languageVersion: 0, blocks: [{ type: 'sp_start', x: 40, y: 40 }] } }, name: '未命名專案' }));
    if (saved && saved.workspace) tile($('tiles-start'), '繼續：' + (saved.name || '未命名專案'), '回到上次編輯的內容。', '#2fb85f', '>', () => restore(saved));
    tile($('tiles-start'), '開啟檔案', '開啟之前儲存的 .json。', '#9966ff', '↑', () => $('file-open').click());
    SAMPLES.forEach((s) => tile($('tiles-sample'), s.name, s.desc, s.color, s.py ? 'Py' : '▶', () => {
      restore(s.py
        ? { name: s.name, workspace: { blocks: { languageVersion: 0, blocks: [{ type: 'sp_start', x: 40, y: 40 }] } }, scene: s.scene, mode: 'python', py: s.py, pyDirty: true }
        : { name: s.name, workspace: s.ws, scene: s.scene });
      if (s.view && SP.showView) SP.showView(s.view);
    }));
  }
  $('btn-home').onclick = () => { stopProgram(); let sv = null; try { sv = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { /* 略 */ } buildHome(sv); $('home').hidden = false; };

  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { saved = null; }
  try { restore(saved && saved.workspace ? saved : { workspace: DEFAULT }); } catch (e) { restore({ workspace: DEFAULT }); }
  buildHome(saved);
  window.addEventListener('resize', () => Blockly.svgResize(ws));
  // 程式區大小一變（右側放大／還原、拖分隔線、換視窗大小）就重算積木區；不靠 resize 事件的先後順序
  if (window.ResizeObserver) {
    let roRaf = 0;
    new ResizeObserver(() => { cancelAnimationFrame(roRaf); roRaf = requestAnimationFrame(() => { Blockly.svgResize(ws); keepBlocksInView(); }); }).observe(document.querySelector('.coding'));
  }
  // 程式區變窄再變寬後，積木可能被捲到抽屜底下：看不到任何一塊積木時，把第一塊捲回可見的地方
  function keepBlocksInView() {
    const top = ws.getTopBlocks(true); if (!top.length) return;
    const m = ws.getMetrics(); if (m.viewWidth < 60) return;
    const vis = top.some((b) => { const r = b.getBoundingRectangle(); const s = ws.scale; return r.right * s > m.viewLeft && r.left * s < m.viewLeft + m.viewWidth && r.bottom * s > m.viewTop && r.top * s < m.viewTop + m.viewHeight; });
    if (!vis) { const r = top[0].getBoundingRectangle(), s = ws.scale; ws.scroll(-(r.left * s) + 30, -(r.top * s) + 30); }
  }
  SP.ws = ws; SP.sim = sim; SP.run = runProgram;
  SP.ui = {      // 給 bench.js（機構單獨測試面板）用
    sim, api, ws, say, setMode, autosave, pySrc, POWER_CSS,
    loadMap: loadMapSrc, isRunning: () => running, isPyDirty: () => pyDirty, mode: () => mode, restore, clearData,
    rebuildHome() { let sv = null; try { sv = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { /* 略 */ } buildHome(sv); },
    loadPython(code) { pySrc.value = code; pyDirty = true; $('py-note').textContent = '已放入範例（不會變回積木）'; setMode('python'); updateGutter(); autosave(); },
    refreshPortSelects() { for (const p of 'ABCDEF') if (portEl[p + 'sel']) portEl[p + 'sel'].value = sim.ports[p]; autosave(); },
  };
  if (SP.onUiReady) SP.onUiReady();
})(window.SP = window.SP || {});
