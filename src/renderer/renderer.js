const stage = document.getElementById("stage");
const pet = document.getElementById("pet");
const resizeHandle = document.getElementById("resize-handle");
const speechBubble = document.getElementById("speech-bubble");
const treat = document.getElementById("treat");

let catalog = { assets: [], states: {}, featured: {} };
let animations = { states: [] };
let settings = {};
let assetsById = new Map();
let statesById = new Map();
let currentState = "idle";
let currentAsset = null;
let facing = 1;
let lockedUntil = 0;
let nextAutoAt = 0;
let lastInputAt = Date.now();
let lastMoveSentAt = 0;
let pointerDown = null;
let dragging = false;
let resizing = false;
let suppressClickUntil = 0;
let hoverStartAt = 0;
let lastHoverActionAt = 0;
let lastWelcomeAt = 0;
let lastIdleSeconds = 0;
let latestSystem = { idleSeconds: 0, fullScreenActive: false };
let latestPayload = null;
let nextRoamAt = 0;
let roamAnimation = null;
let speechTimer = null;
let nextPassiveSpeechAt = 0;

const CLICK_DRAG_THRESHOLD = 5;
const HOVER_INTERACTION_MS = 1400;
const HOVER_COOLDOWN_MS = 12000;
const WELCOME_COOLDOWN_MS = 30000;
const STARTUP_AUTO_DELAY_MS = 1200;
const AUTO_RANDOM_DURATION_MS = [3500, 7000];
const INTERACTION_RANDOM_DURATION_MS = [2600, 5200];
const ROAM_DISTANCE_RANGE = [60, 220];
const ROAM_DURATION_RANGE = [2200, 5200];
const ROAM_AFTER_USER_MS = 10000;
const FEED_LOCK_MS = 6500;
const PASSIVE_SPEECH_RANGE = [30000, 90000];
const FOLLOW_MULTIPLIER = {
  off: 0,
  light: 0.45,
  standard: 1,
  active: 1.55
};
const SPEECH_LINES = {
  passive: [
    "我在陪你呢",
    "今天也要加油",
    "要不要休息一下",
    "别忘了喝水",
    "我刚才巡逻了一圈",
    "桌面很安全，我看着呢",
    "写累了就眨眨眼",
    "今天也辛苦啦",
    "我会乖乖待着",
    "要不要伸个懒腰",
    "我在旁边给你加油",
    "喵～"
  ],
  click: [
    "摸摸我？",
    "开心！",
    "你叫我吗？",
    "再摸一下也可以",
    "我收到你的摸摸了",
    "今天也陪你",
    "喵～",
    "我在这里",
    "要不要喂我猫条",
    "我精神起来了"
  ],
  roam: [
    "我刚刚散步回来",
    "我在桌面上转一转",
    "这里也要检查一下",
    "我换个地方陪你",
    "小小散步完成",
    "这边风景不错",
    "我轻轻走，不打扰你",
    "喵～"
  ],
  welcome: [
    "欢迎回来",
    "我在陪你呢",
    "你回来啦",
    "刚刚我有乖乖等你",
    "继续一起加油吧"
  ],
  feed: [
    "谢谢你的猫条！",
    "好吃！",
    "喵～还想要",
    "开心！",
    "我吃饱一点点了",
    "这个味道不错",
    "谢谢投喂员",
    "猫条能量补充完成",
    "下次还要这个",
    "我会更努力陪你"
  ],
  fedRecently: [
    "刚吃过啦，等一下再喂我吧",
    "肚肚还在消化",
    "猫条冷却中",
    "等一下再投喂我吧"
  ],
  quietOn: [
    "我会乖乖安静的",
    "收到，我轻一点",
    "我先安静陪你"
  ],
  quietOff: [
    "我又可以陪你玩啦",
    "我恢复活力啦",
    "继续陪你！"
  ]
};

function randomBetween(range) {
  const [min, max] = Array.isArray(range) ? range : [4000, 9000];
  return min + Math.random() * (max - min);
}

function randomInt(range) {
  return Math.round(randomBetween(range));
}

function choose(list) {
  if (!list || !list.length) return null;
  return list[Math.floor(Math.random() * list.length)];
}

function chooseId(ids) {
  if (!ids || !ids.length) return null;
  const alternatives = ids.filter((id) => id !== currentAsset?.id);
  return choose(alternatives.length ? alternatives : ids);
}

function uniqueValues(values) {
  return [...new Set(values.filter(Boolean))];
}

function todayString() {
  return new Date().toISOString().slice(0, 10);
}

function easeInOut(t) {
  return t < 0.5 ? 2 * t * t : 1 - ((-2 * t + 2) ** 2) / 2;
}

function clampToArea(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function categoryIds(category) {
  if (category === "gallery") return catalog.assets.map((asset) => asset.id);
  return catalog.states?.[category] || [];
}

function idsForCategories(categories) {
  const ids = [];
  for (const category of categories || []) ids.push(...categoryIds(category));
  return uniqueValues(ids);
}

function idsForState(stateId, options = {}) {
  const { fallback = true } = options;
  const state = statesById.get(stateId);
  const ids = state ? idsForCategories(state.categories) : [];
  if (ids.length || !fallback) return ids;
  const fallbackIds = categoryIds("idle");
  return fallbackIds.length ? fallbackIds : categoryIds("gallery");
}

function firstAvailableState(stateIds) {
  return stateIds.find((stateId) => statesById.has(stateId) && idsForState(stateId, { fallback: false }).length);
}

function mainRandomIds() {
  return catalog.assets.map((asset) => asset.id);
}

function setAsset(asset) {
  if (!asset || currentAsset?.id === asset.id) return;
  currentAsset = asset;
  pet.src = asset.url || `../../${asset.path}`;
}

function lockFor(duration) {
  lockedUntil = Date.now() + Math.max(2200, Math.min(duration, 9000));
}

function schedulePassiveSpeech(delay = randomBetween(PASSIVE_SPEECH_RANGE)) {
  nextPassiveSpeechAt = Date.now() + delay;
}

function showSpeech(text, options = {}) {
  if (!text || !settings.speechEnabled) return false;
  const { force = false, duration = randomInt([2500, 5000]) } = options;
  if (!force && (settings.quietMode || latestSystem.fullScreenActive)) return false;

  clearTimeout(speechTimer);
  speechBubble.textContent = text;
  speechBubble.classList.add("show");
  speechTimer = setTimeout(() => {
    speechBubble.classList.remove("show");
  }, duration);
  if (!force) schedulePassiveSpeech();
  return true;
}

function showSpeechFrom(group, options = {}) {
  return showSpeech(choose(SPEECH_LINES[group]) || "", options);
}

function maybePassiveSpeech() {
  const now = Date.now();
  if (!settings.speechEnabled || settings.quietMode || latestSystem.fullScreenActive) return;
  if (dragging || resizing || pointerDown || roamAnimation || now < lockedUntil || now < nextPassiveSpeechAt) return;
  showSpeechFrom("passive");
}

function showTreat() {
  treat.classList.remove("show");
  pet.classList.remove("feed-happy");
  void treat.offsetWidth;
  treat.classList.add("show");
  pet.classList.add("feed-happy");
  setTimeout(() => pet.classList.remove("feed-happy"), 1050);
}

function cancelRoam(delay = ROAM_AFTER_USER_MS) {
  roamAnimation = null;
  nextRoamAt = Date.now() + delay;
}

function roamInterval() {
  return randomBetween(settings.roamIntervalRange || [12000, 35000]);
}

function shouldPauseRoam(payload = latestPayload) {
  if (!payload) return true;
  if (!settings.roamEnabled || settings.quietMode || latestSystem.fullScreenActive) return true;
  if (dragging || resizing || pointerDown || payload.menuOpen) return true;
  if (Date.now() < lockedUntil) return true;
  const bounds = payload.bounds;
  const cursor = payload.cursor;
  const centerX = bounds.x + bounds.width / 2;
  const centerY = bounds.y + bounds.height / 2;
  return Math.hypot(cursor.x - centerX, cursor.y - centerY) < 170;
}

function startRoam(payload) {
  const bounds = payload.bounds;
  const area = payload.workArea;
  const distance = randomBetween(ROAM_DISTANCE_RANGE);
  const angle = Math.random() * Math.PI * 2;
  const targetX = clampToArea(bounds.x + Math.cos(angle) * distance, area.x, area.x + area.width - bounds.width);
  const targetY = clampToArea(bounds.y + Math.sin(angle) * distance * 0.55, area.y, area.y + area.height - bounds.height);

  if (Math.hypot(targetX - bounds.x, targetY - bounds.y) < 28) {
    nextRoamAt = Date.now() + randomBetween([4000, 9000]);
    return;
  }

  facing = targetX >= bounds.x ? 1 : -1;
  roamAnimation = {
    startX: bounds.x,
    startY: bounds.y,
    targetX,
    targetY,
    startAt: Date.now(),
    duration: randomBetween(ROAM_DURATION_RANGE)
  };
  setState(firstAvailableState(["walk", "relax", "idle"]) || "idle", { persist: false });
}

function updateRoam(payload) {
  const now = Date.now();
  if (shouldPauseRoam(payload)) {
    if (roamAnimation) cancelRoam();
    return;
  }

  if (roamAnimation) {
    const t = Math.min(1, (now - roamAnimation.startAt) / roamAnimation.duration);
    const eased = easeInOut(t);
    const bob = Math.sin(t * Math.PI * 2) * 4;
    window.snowcat.setWindowPosition({
      x: roamAnimation.startX + (roamAnimation.targetX - roamAnimation.startX) * eased,
      y: roamAnimation.startY + (roamAnimation.targetY - roamAnimation.startY) * eased + bob
    });
    if (t >= 1) {
      roamAnimation = null;
      nextRoamAt = now + roamInterval();
      if (Math.random() < 0.34) showSpeechFrom("roam");
    }
    return;
  }

  if (!nextRoamAt) nextRoamAt = now + randomBetween([3000, 9000]);
  if (now >= nextRoamAt) startRoam(payload);
}

function handleFeed() {
  const now = Date.now();
  const today = todayString();
  const cooldown = Number(settings.feedCooldownMs) || 7000;
  if (settings.lastFeedDate === today && now - (Number(settings.lastFedAt) || 0) < cooldown) {
    showSpeechFrom("fedRecently", { force: true, duration: 2800 });
    lockedUntil = Math.max(lockedUntil, now + 1800);
    cancelRoam(cooldown);
    return;
  }

  const currentCount = settings.lastFeedDate === today ? Number(settings.feedCountToday) || 0 : 0;
  const nextCount = currentCount + 1;
  settings = { ...settings, feedCountToday: nextCount, lastFeedDate: today, lastFedAt: now };
  window.snowcat.updateSettings({
    feedCountToday: nextCount,
    lastFeedDate: today,
    lastFedAt: now
  });
  cancelRoam(FEED_LOCK_MS + 3000);
  lockedUntil = now + FEED_LOCK_MS;
  showTreat();
  setState(firstAvailableState(["happy", "success", "jump", "click", "idle"]) || "idle", {
    lock: true,
    bounce: true,
    persist: false
  });
  showSpeechFrom("feed", { force: true, duration: 3600 });
}

function setDirectAsset(assetId, stateId = "gallery", options = {}) {
  const asset = assetsById.get(assetId);
  if (!asset) return false;
  const { lock = false, bounce = false, persist = true, durationMs = null } = options;
  const state = statesById.get(stateId);
  const duration = randomBetween(durationMs || state?.durationMs || [2200, 6200]);
  currentState = stateId;
  window.snowcat.updateRuntimeState(stateId);
  setAsset(asset);
  nextAutoAt = Date.now() + duration;
  if (lock) lockFor(duration);
  pet.classList.toggle("sleepy", stateId === "sleep" || stateId === "relax");
  if (bounce) runBounce();
  if (persist) window.snowcat.updateSettings({ lastState: stateId });
  return true;
}

function playPool(categories, stateId = "idle", options = {}) {
  const ids = idsForCategories(categories);
  const assetId = chooseId(ids);
  if (!assetId) return false;
  return setDirectAsset(assetId, stateId, options);
}

function playMainRandom(options = {}) {
  const assetId = chooseId(mainRandomIds());
  if (!assetId) return false;
  return setDirectAsset(assetId, "idle", {
    ...options,
    durationMs: options.durationMs || AUTO_RANDOM_DURATION_MS
  });
}

function normalizeState(stateId) {
  if (stateId === "drag") return firstAvailableState(["walk", "relax", "idle"]) || "idle";
  if (stateId === "sleep" && !idsForState("sleep", { fallback: false }).length) {
    return firstAvailableState(["relax", "waiting", "idle"]) || "idle";
  }
  return stateId;
}

function runBounce() {
  pet.classList.remove("bounce");
  void pet.offsetWidth;
  pet.classList.add("bounce");
}

function setState(stateId, options = {}) {
  const now = Date.now();
  const { lock = false, bounce = false, persist = true } = options;
  const isDragCommand = stateId === "drag";
  if ((dragging || resizing) && !isDragCommand) return false;
  if (now < lockedUntil && !lock && stateId !== "attention") return false;

  if (stateId === "random-main" || stateId === "random-gallery") {
    return playMainRandom({ lock, bounce, persist: false });
  }

  const normalized = normalizeState(stateId);
  const ids = idsForState(normalized, { fallback: normalized !== "sleep" });
  const asset = assetsById.get(chooseId(ids));
  if (!asset) return false;

  currentState = normalized;
  window.snowcat.updateRuntimeState(normalized);
  setAsset(asset);

  const state = statesById.get(normalized);
  const duration = randomBetween(state?.durationMs || [5000, 11000]);
  nextAutoAt = Date.now() + duration;
  if (lock) lockFor(duration);

  pet.classList.toggle("sleepy", normalized === "sleep" || normalized === "relax");
  if (bounce) runBounce();
  if (persist) window.snowcat.updateSettings({ lastState: normalized });
  return true;
}

function playInteractiveExpression() {
  const played = playMainRandom({
    lock: true,
    bounce: true,
    persist: false,
    durationMs: INTERACTION_RANDOM_DURATION_MS
  });
  showSpeechFrom("click", { force: true });
  cancelRoam(ROAM_AFTER_USER_MS);
  return played;
}

function playRestState() {
  const stateId = firstAvailableState(["sleep", "relax", "waiting", "idle"]) || "idle";
  return setState(stateId, { lock: true, persist: false });
}

function playWaitingState() {
  const stateId = firstAvailableState(["waiting", "attention", "relax", "idle"]) || "idle";
  return setState(stateId, { lock: true, persist: false });
}

function handleScreenAwareness() {
  if (!settings.screenAwareEnabled || dragging || resizing || Date.now() < lockedUntil) return false;

  const now = Date.now();
  const idleSeconds = Number(latestSystem.idleSeconds) || 0;
  const fullScreenActive = Boolean(latestSystem.fullScreenActive);

  if (lastIdleSeconds >= 180 && idleSeconds < 8 && now - lastWelcomeAt > WELCOME_COOLDOWN_MS) {
    lastWelcomeAt = now;
    playInteractiveExpression();
    showSpeechFrom("welcome", { force: true });
    lastIdleSeconds = idleSeconds;
    return true;
  }

  lastIdleSeconds = idleSeconds;

  if (fullScreenActive) {
    if (now >= nextAutoAt && currentState !== "idle") setState("idle", { persist: false });
    nextAutoAt = Math.max(nextAutoAt, now + 30000);
    return true;
  }

  if (idleSeconds >= 600) return playRestState();
  if (idleSeconds >= 180) return playWaitingState();
  return false;
}

function autoTick() {
  const now = Date.now();
  if (dragging || resizing || roamAnimation || now < lockedUntil || now < nextAutoAt) return;
  if (handleScreenAwareness()) return;
  if (!settings.randomEnabled) return;
  playMainRandom({ persist: false });
}

function updateFacing(payload) {
  const centerX = payload.bounds.x + payload.bounds.width / 2;
  const nextFacing = payload.cursor.x >= centerX ? 1 : -1;
  if (nextFacing !== facing) facing = nextFacing;
  const tilt = Math.max(-5, Math.min(5, (payload.cursor.y - (payload.bounds.y + payload.bounds.height / 2)) / 45));
  pet.style.transform = `scaleX(${facing}) rotate(${tilt}deg)`;
}

function updateSoftFollow(payload) {
  if (pointerDown || dragging || resizing || !settings.followEnabled) return;
  const multiplier = FOLLOW_MULTIPLIER[settings.followStrength] ?? 1;
  if (multiplier <= 0) return;

  const now = Date.now();
  const bounds = payload.bounds;
  const cursor = payload.cursor;
  const center = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
  const dx = cursor.x - center.x;
  const dy = cursor.y - center.y;
  const distance = Math.hypot(dx, dy);

  if (distance < 220 && currentState !== "attention" && now > lockedUntil) setState("attention", { persist: false });
  if (distance >= 240) return;
  if (now - lastMoveSentAt < 90) return;

  const strength = Math.min(1, Math.max(0, (240 - distance) / 240)) * multiplier;
  lastMoveSentAt = now;
  window.snowcat.setWindowPosition({
    x: bounds.x + dx * 0.035 * strength,
    y: bounds.y + dy * 0.025 * strength
  });
}

function updateHoverInteraction() {
  const now = Date.now();
  if (!hoverStartAt || dragging || resizing || now < lockedUntil) return;
  if (now - hoverStartAt < HOVER_INTERACTION_MS || now - lastHoverActionAt < HOVER_COOLDOWN_MS) return;
  lastHoverActionAt = now;
  playInteractiveExpression();
}

function startDragIfNeeded(event) {
  if (!pointerDown || dragging || resizing) return;
  const dx = event.clientX - pointerDown.x;
  const dy = event.clientY - pointerDown.y;
  if (Math.hypot(dx, dy) < CLICK_DRAG_THRESHOLD) return;
  dragging = true;
  cancelRoam(ROAM_AFTER_USER_MS);
  suppressClickUntil = Date.now() + 450;
  pet.classList.remove("pressing");
  pet.classList.add("dragging");
  window.snowcat.startDrag({ offsetX: pointerDown.offsetX, offsetY: pointerDown.offsetY });
}

function finishPointerGesture() {
  if (!pointerDown) return;
  const wasDragging = dragging;
  pointerDown = null;
  pet.classList.remove("pressing");

  if (wasDragging) {
    dragging = false;
    pet.classList.remove("dragging");
    window.snowcat.stopDrag();
    lockedUntil = Date.now() + 1200;
    cancelRoam(ROAM_AFTER_USER_MS);
    return;
  }

  if (Date.now() >= suppressClickUntil) {
    lastInputAt = Date.now();
    playInteractiveExpression();
  }
}

function finishResize() {
  if (!resizing) return;
  resizing = false;
  document.body.classList.remove("resizing");
  window.snowcat.stopResize();
  lockedUntil = Date.now() + 1200;
  cancelRoam(ROAM_AFTER_USER_MS);
}

async function loadData() {
  const payload = await window.snowcat.getCatalog();
  catalog = payload.catalog;
  animations = payload.animations;
  settings = await window.snowcat.getSettings();
  assetsById = new Map(catalog.assets.map((asset) => [asset.id, asset]));
  statesById = new Map((animations.states || []).filter((state) => !state.id.startsWith("ai_")).map((state) => [state.id, state]));
  if (!setState(settings.lastState || "idle", { persist: false })) setState("idle", { persist: false });
  if (settings.randomEnabled !== false) {
    nextAutoAt = Date.now() + STARTUP_AUTO_DELAY_MS;
  }
  nextRoamAt = Date.now() + randomBetween([5000, 12000]);
  schedulePassiveSpeech(randomBetween(PASSIVE_SPEECH_RANGE));
}

function bindEvents() {
  window.snowcat.onPointer((payload) => {
    latestPayload = payload;
    settings = payload.settings || settings;
    latestSystem = payload.system || latestSystem;
    updateFacing(payload);
    updateSoftFollow(payload);
    updateHoverInteraction();
    updateRoam(payload);
    maybePassiveSpeech();
    autoTick();
  });

  window.snowcat.onSettingsChanged((nextSettings) => {
    const wasQuiet = Boolean(settings.quietMode);
    settings = nextSettings;
    if (!wasQuiet && settings.quietMode) {
      cancelRoam(30000);
      showSpeechFrom("quietOn", { force: true, duration: 2800 });
    } else if (wasQuiet && !settings.quietMode) {
      nextRoamAt = Date.now() + randomBetween([3000, 9000]);
      showSpeechFrom("quietOff", { force: true, duration: 2800 });
    }
  });

  window.snowcat.onStateCommand((command) => {
    lastInputAt = Date.now();
    if (typeof command === "string") {
      cancelRoam(ROAM_AFTER_USER_MS);
      setState(command, { lock: true, bounce: command.includes("random") || command === "success" || command === "click" });
      return;
    }
    if (!command || typeof command !== "object") return;
    cancelRoam(ROAM_AFTER_USER_MS);
    if (command.type === "asset") {
      setDirectAsset(command.assetId, command.stateId || "gallery", { lock: true, bounce: true });
    } else if (command.type === "state") {
      setState(command.stateId, { lock: true, bounce: true });
    } else if (command.type === "pool") {
      if (command.groupId === "random") playMainRandom({ lock: true, bounce: true, persist: false });
      else playPool(command.categories || [], command.groupId || "idle", { lock: true, bounce: true, persist: false });
    } else if (command.type === "feed") {
      handleFeed();
    }
  });

  pet.addEventListener("mouseenter", () => {
    hoverStartAt = Date.now();
  });

  pet.addEventListener("mouseleave", () => {
    hoverStartAt = 0;
  });

  pet.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    cancelRoam(ROAM_AFTER_USER_MS);
    pointerDown = null;
    if (dragging) {
      dragging = false;
      pet.classList.remove("dragging");
      window.snowcat.stopDrag();
    }
    lastInputAt = Date.now();
    window.snowcat.showMenu();
  });

  pet.addEventListener("dblclick", (event) => {
    event.preventDefault();
    if (settings.doubleClickHide) window.snowcat.hideWindow();
  });

  pet.addEventListener("mousedown", (event) => {
    if (event.button !== 0 || resizing) return;
    event.preventDefault();
    pointerDown = {
      x: event.clientX,
      y: event.clientY,
      offsetX: event.clientX,
      offsetY: event.clientY
    };
    lastInputAt = Date.now();
    pet.classList.add("pressing");
  });

  window.addEventListener("mousemove", startDragIfNeeded);

  resizeHandle.addEventListener("mousedown", (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    pointerDown = null;
    cancelRoam(ROAM_AFTER_USER_MS);
    resizing = true;
    suppressClickUntil = Date.now() + 500;
    lastInputAt = Date.now();
    document.body.classList.add("resizing");
    window.snowcat.startResize();
  });

  window.addEventListener("mouseup", () => {
    finishPointerGesture();
    finishResize();
  });

  window.addEventListener("blur", () => {
    finishPointerGesture();
    finishResize();
  });

  window.addEventListener("keydown", (event) => {
    if (event.key === " ") setState("random-main", { lock: true, bounce: true });
  });

  pet.addEventListener("error", () => {
    const fallback = assetsById.get(chooseId(categoryIds("idle"))) || assetsById.get(chooseId(categoryIds("gallery")));
    if (fallback && fallback.id !== currentAsset?.id) setAsset(fallback);
  });
}

bindEvents();
loadData().catch((error) => {
  console.error(error);
});
