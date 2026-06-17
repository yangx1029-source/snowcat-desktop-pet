const menu = document.getElementById("menu");
const status = document.getElementById("status");
const statusDot = document.getElementById("status-dot");
const title = document.getElementById("pet-name-title");
const companion = document.getElementById("companion");
const followOptions = document.getElementById("follow-options");
const scrollArea = document.getElementById("scroll-area");
const opacityRange = document.getElementById("opacityRange");
const opacityText = document.getElementById("opacityText");
const petNameInput = document.getElementById("petNameInput");
const feedCountText = document.getElementById("feedCountText");
const feedCountReadonly = document.getElementById("feedCountReadonly");
const moreToggle = document.getElementById("more-toggle");
const moreSettings = document.getElementById("more-settings");
const randomButton = document.querySelector("[data-action='random-expression']");

let moreOpen = false;

function enabledText(value) {
  return value ? "\u5f00\u542f" : "\u5173\u95ed";
}

function activeFollowValue(settings) {
  return settings.followEnabled ? settings.followStrength : "off";
}

function setRangeProgress(percent) {
  opacityRange.style.setProperty("--range-progress", `${percent}%`);
}

function setToggleText(id, value) {
  const text = document.getElementById(`${id}Text`);
  if (text) text.textContent = enabledText(value);

  const button = document.querySelector(`[data-toggle="${id}"]`);
  if (button) button.classList.toggle("enabled", Boolean(value));
}

function renderFollowOptions(payload) {
  followOptions.textContent = "";

  const active = activeFollowValue(payload.settings || {});
  for (const option of payload.followOptions || []) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = option.label;
    button.className = option.value === active ? "active" : "";
    button.addEventListener("click", () => {
      window.snowcat.menuAction({ type: "follow", value: option.value });
    });
    followOptions.appendChild(button);
  }
}

function render(payload) {
  const settings = payload.settings || {};
  const petName = settings.petName || "SnowCat";
  const opacityPercent = Math.round((settings.opacity || 1) * 100);
  const statusLabel = payload.statusLabel || "\u966a\u4f34\u4e2d";

  title.textContent = petName;
  status.textContent = statusLabel;
  companion.textContent = `\u5df2\u966a\u4f34 ${payload.companionMinutes || 0} \u5206\u949f`;
  statusDot.classList.toggle("quiet", statusLabel === "\u5b89\u9759\u4e2d");

  setToggleText("quietMode", settings.quietMode);
  setToggleText("randomEnabled", settings.randomEnabled);
  setToggleText("screenAwareEnabled", settings.screenAwareEnabled);
  setToggleText("alwaysOnTop", settings.alwaysOnTop);
  setToggleText("autoLaunch", settings.autoLaunch);
  setToggleText("doubleClickHide", settings.doubleClickHide);
  setToggleText("edgeSnap", settings.edgeSnap);
  setToggleText("roamEnabled", settings.roamEnabled);
  setToggleText("speechEnabled", settings.speechEnabled);

  const feedCount = Number(settings.feedCountToday) || 0;
  feedCountText.textContent = `\u4eca\u65e5 ${feedCount} \u6b21`;
  feedCountReadonly.textContent = `${feedCount} \u6b21`;

  document.getElementById("sizeText").textContent = `${payload.windowSizePercent || 100}%`;
  opacityText.textContent = `${opacityPercent}%`;
  opacityRange.value = String(opacityPercent);
  setRangeProgress(opacityPercent);

  if (document.activeElement !== petNameInput) {
    petNameInput.value = petName;
  }

  renderFollowOptions(payload);

  if (payload.maxBodyHeight) {
    scrollArea.style.maxHeight = `${payload.maxBodyHeight}px`;
  }
}

function submitPetName() {
  const value = petNameInput.value.trim();
  window.snowcat.menuAction({ type: "pet-name", value });
}

function setMoreOpen(nextOpen) {
  moreOpen = nextOpen;
  moreSettings.classList.toggle("open", moreOpen);
  moreToggle.setAttribute("aria-expanded", String(moreOpen));
  moreToggle.textContent = moreOpen
    ? "\u6536\u8d77\u66f4\u591a\u8bbe\u7f6e"
    : "\u66f4\u591a\u8bbe\u7f6e";
}

document.addEventListener("click", (event) => {
  const toggle = event.target.closest("[data-toggle]");
  if (toggle) {
    window.snowcat.menuAction({ type: "toggle", key: toggle.dataset.toggle });
    return;
  }

  const action = event.target.closest("[data-action]");
  if (!action) return;

  if (action.dataset.action === "random-expression") {
    randomButton.classList.remove("flash");
    void randomButton.offsetWidth;
    randomButton.classList.add("flash");
  }

  window.snowcat.menuAction({ type: action.dataset.action });
});

moreToggle.addEventListener("click", () => {
  setMoreOpen(!moreOpen);
});

opacityRange.addEventListener("input", () => {
  opacityText.textContent = `${opacityRange.value}%`;
  setRangeProgress(Number(opacityRange.value));
});

opacityRange.addEventListener("change", () => {
  window.snowcat.menuAction({ type: "opacity", value: Number(opacityRange.value) / 100 });
});

petNameInput.addEventListener("change", submitPetName);
petNameInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    submitPetName();
    petNameInput.blur();
  }
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") window.snowcat.closeMenu();
});

setMoreOpen(false);

window.snowcat.onMenuData(render);
window.snowcat.onMenuClosing(() => {
  menu.classList.add("closing");
});
