const bridge = window.AstrBotPluginPage;
const rowsElement = document.querySelector("#rows");
const template = document.querySelector("#row-template");
const emptyState = document.querySelector("#empty-state");
const saveButton = document.querySelector("#save");
const exportButton = document.querySelector("#export-config");
const statusElement = document.querySelector("#status");
const cookieInput = document.querySelector("#cookie-input");
const cookieParseButton = document.querySelector("#cookie-parse");
const cookieSaveButton = document.querySelector("#cookie-save");
let invalidRows = [];
let monitoredAccounts = [];
let monitorUrls = [];
let statisticsDays = [];
let selectedStatisticsDate = "";
const defaultAvatarSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="32" fill="#e7eaf0"/><circle cx="32" cy="24" r="12" fill="#a7afbd"/><path d="M12 57c2-13 10-20 20-20s18 7 20 20" fill="#a7afbd"/></svg>`;
const defaultAvatarUrl = `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(defaultAvatarSvg)}`;

function createAccountAvatar(url, className = "account-avatar") {
  const avatar = document.createElement("img");
  avatar.className = className;
  avatar.src = url || defaultAvatarUrl;
  avatar.alt = "";
  avatar.addEventListener("error", () => {
    if (avatar.dataset.fallback !== "true") {
      avatar.dataset.fallback = "true";
      avatar.src = defaultAvatarUrl;
    }
  });
  return avatar;
}

function renderRuntimeStatus(status = {}) {
  const lastPush = document.querySelector("#last-push-time");
  const nextPush = document.querySelector("#next-push-time");
  const cookieStatus = document.querySelector("#cookie-status");
  const cookieDot = document.querySelector("#cookie-status-dot");
  const checkedAt = document.querySelector("#cookie-checked-at");
  const cookieLabels = {
    valid: "已生效",
    invalid: "已失效",
    error: "暂时无法验证",
    unconfigured: "未配置",
    unknown: "待验证",
  };
  const cookieClasses = {
    valid: "status-valid",
    invalid: "status-invalid",
    error: "status-error",
    unconfigured: "status-unconfigured",
    unknown: "status-unknown",
  };
  const cookieState = cookieClasses[status.cookie_status] ? status.cookie_status : "unknown";
  lastPush.textContent = status.last_push_time || "暂无记录";
  nextPush.textContent = status.next_push_label || status.next_push_time || "等待监控任务启动";
  cookieStatus.textContent = cookieLabels[cookieState];
  cookieDot.className = `status-dot ${cookieClasses[cookieState]}`;
  checkedAt.textContent = status.cookie_checked_at ? `最近检查 ${status.cookie_checked_at}` : "尚未检查";

  const readinessElement = document.querySelector("#weibo-readiness");
  const readiness = status.weibo_readiness;
  if (!readiness || !readiness.state) {
    readinessElement.hidden = true;
    return;
  }
  const stateLabels = { ready: "已就绪", degraded: "部分就绪", pending: "待验证", blocked: "未就绪" };
  readinessElement.hidden = false;
  readinessElement.className = `readiness-notice readiness-${readiness.state}`;
  document.querySelector("#weibo-readiness-title").textContent = `微博动态推送：${readiness.label || stateLabels[readiness.state] || "状态未知"}`;
  const issues = [...(readiness.blockers || []), ...(readiness.warnings || [])];
  document.querySelector("#weibo-readiness-issues").replaceChildren(...issues.map((issue) => {
    const item = document.createElement("li");
    item.textContent = `${issue.message} ${issue.action}`;
    return item;
  }));
}

const cookieStatusLabels = { valid: "已生效", invalid: "已失效", error: "暂时无法验证", unconfigured: "未配置", unknown: "待验证" };

function cookieFieldChips(fields = []) {
  const list = document.createElement("div");
  list.className = "cookie-field-list";
  list.replaceChildren(...fields.map((field) => {
    const item = document.createElement("div");
    item.className = `cookie-field${field.present ? "" : " missing"}`;
    const label = document.createElement("span");
    label.textContent = field.label || field.name;
    const value = document.createElement("code");
    value.textContent = field.present ? field.masked_value : "缺失";
    item.append(label, value);
    return item;
  }));
  return list;
}

function renderCookieSettings(settings = {}) {
  const current = document.querySelector("#cookie-current");
  const masked = document.querySelector("#cookie-current-masked");
  const meta = document.querySelector("#cookie-current-meta");
  current.hidden = !settings.configured;
  if (!settings.configured) return;
  masked.textContent = settings.cookie_masked || "（无 Cookie）";
  const status = cookieStatusLabels[settings.cookie_status] || settings.cookie_status || "unknown";
  const pieces = [
    `状态：${status}`,
    settings.cookie_checked_at ? `最近检查：${settings.cookie_checked_at}` : "",
    settings.expires_at ? `有效期至：${settings.expires_at}${settings.expired ? "（已过期）" : ""}` : "",
  ];
  const cooldown = (settings.rate_limit_cooldowns || []).map((item) => `${item.domain} 冷却 ${Math.ceil(item.remaining_seconds / 60)} 分钟`).join("；");
  if (cooldown) pieces.push(`⚠️ ${cooldown}`);
  meta.textContent = pieces.filter(Boolean).join(" · ");
}

function renderCookieResult(result = {}, error = null) {
  const box = document.querySelector("#cookie-result");
  const verification = result.verification || {};
  if (error) {
    box.hidden = false;
    box.className = "cookie-result invalid";
    box.replaceChildren();
    const title = document.createElement("strong");
    title.textContent = "❌ 请求失败";
    const message = document.createElement("p");
    message.textContent = error.message || String(error);
    box.append(title, message);
    return;
  }
  const ok = verification.verified === true;
  const saved = result.saved === true;
  box.hidden = false;
  box.className = `cookie-result ${ok ? "valid" : "invalid"}`;
  box.replaceChildren();
  const title = document.createElement("strong");
  title.textContent = saved
    ? "✅ Cookie 已保存并通过验证"
    : ok
      ? "✅ Cookie 解析成功且验证有效（尚未写入配置）"
      : "❌ Cookie 未通过验证";
  const message = document.createElement("p");
  message.textContent = saved
    ? (result.message || "Cookie 已保存，无需重启插件即可生效")
    : (verification.message || result.message || "请重新获取 m.weibo.cn Cookie");
  box.append(title, message);
  const parsed = result.parse;
  if (parsed) {
    if (parsed.expires_at) {
      const expiry = document.createElement("p");
      expiry.textContent = `ALF 有效期：${parsed.expires_at}${parsed.expired ? "（已过期）" : ""}`;
      box.append(expiry);
    }
    if (Array.isArray(parsed.fields) && parsed.fields.length) box.append(cookieFieldChips(parsed.fields));
    if (Array.isArray(parsed.warnings) && parsed.warnings.length) {
      const warnings = document.createElement("ul");
      warnings.className = "cookie-warnings";
      warnings.replaceChildren(...parsed.warnings.map((warning) => {
        const item = document.createElement("li");
        item.textContent = warning;
        return item;
      }));
      box.append(warnings);
    }
  }
  const runtime = result.runtime_status || {};
  const cooldown = (runtime.anti_ban || {}).cooldown_domains || [];
  if (cooldown.length) {
    const note = document.createElement("p");
    note.className = "cookie-cooldown";
    note.textContent = `当前风控冷却：${cooldown.map((item) => `${item.domain}（剩余 ${Math.ceil(item.remaining_seconds / 60)} 分钟）`).join("；")}`;
    box.append(note);
  }
}

async function submitCookie(action) {
  const raw = cookieInput.value.trim();
  if (!raw) {
    setStatus("请先粘贴 Cookie。", "error");
    return;
  }
  const button = action === "save" ? cookieSaveButton : cookieParseButton;
  button.disabled = true;
  setStatus(action === "save" ? "正在验证并保存 Cookie…" : "正在解析并验证 Cookie…");
  try {
    const result = await bridge.apiPost("cookie-settings", { cookie: raw, action });
    renderCookieResult(result);
    if (result.runtime_status) renderRuntimeStatus(result.runtime_status);
    if (result.saved) {
      cookieInput.value = "";
      setStatus("Cookie 已保存并通过验证，无需重启插件即可生效。", "success");
    } else if (result.verification?.verified) {
      setStatus("Cookie 解析验证通过，但尚未保存；点击“验证通过后保存”写入配置。", "success");
    } else {
      setStatus("Cookie 解析/验证完成，但未写入配置。", "warning");
    }
  } catch (error) {
    renderCookieResult({}, error);
    setStatus(`Cookie 操作失败：${error.message}`, "error");
  } finally {
    button.disabled = false;
  }
}

async function refreshCookieSettings() {
  try {
    renderCookieSettings(await bridge.apiGet("cookie-settings"));
  } catch (error) {
    // Cookie 状态刷新失败不影响订阅配置页面的使用。
  }
}

async function refreshMonitoredAccounts() {
  try {
    const data = await bridge.apiGet("subscription-mappings");
    if (Array.isArray(data.monitored_accounts)) monitoredAccounts = data.monitored_accounts;
    rebuildMonitoredAccounts();
    renderMonitors();
    refreshAccountSelectors();
  } catch (error) {
    // 最近微博日期刷新失败不影响订阅配置页面的使用。
  }
}

async function copyText(text) {
  if (navigator.clipboard && window.isSecureContext) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.append(textarea);
  textarea.focus();
  textarea.select();
  const copied = document.execCommand("copy");
  textarea.remove();
  if (!copied) throw new Error("浏览器拒绝了复制操作");
}

function setStatus(message, tone = "") {
  statusElement.textContent = message;
  statusElement.className = tone;
}

function updateRowMode(row) {
  const isAll = row.querySelector(".mode").value === "all";
  const checklist = row.querySelector(".uid-checklist");
  checklist.classList.toggle("is-disabled", isAll);
  checklist.querySelectorAll("input").forEach((input) => { input.disabled = isAll; });
  if (isAll) checklist.querySelectorAll("input").forEach((input) => { input.checked = false; });
}

function setAccountOptions(checklist, selectedUids = []) {
  const selected = new Set(selectedUids);
  const options = [...monitoredAccounts];
  selectedUids.filter((uid) => !options.some((account) => account.uid === uid)).forEach((uid) => {
    options.push({ uid, label: `${uid}（当前不在监控列表中）` });
  });
  checklist.replaceChildren(...options.map((account) => {
    const label = document.createElement("label");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.value = account.uid;
    input.checked = selected.has(account.uid);
    label.append(createAccountAvatar(account.avatar_url, "account-avatar small"));
    const text = document.createElement("span");
    text.textContent = account.label;
    label.prepend(input);
    label.append(text);
    return label;
  }));
}

function toAccountOption(raw) {
  const value = raw.trim();
  if (/^\d+$/.test(value)) return { uid: value, label: `UID ${value}` };
  const match = value.match(/weibo\.(?:com|cn)\/u\/(\d+)/);
  return match ? { uid: match[1], label: `UID ${match[1]}` } : null;
}

function rebuildMonitoredAccounts() {
  const cached = new Map(monitoredAccounts.map((account) => [account.uid, account]));
  monitoredAccounts = monitorUrls.map(toAccountOption).filter(Boolean).map((account) => ({
    ...account,
    ...(cached.get(account.uid) || {}),
  }));
}

function refreshAccountSelectors() {
  document.querySelectorAll(".uid-checklist").forEach((checklist) => {
    const selected = [...checklist.querySelectorAll("input:checked")].map((input) => input.value);
    setAccountOptions(checklist, selected);
    updateRowMode(checklist.closest(".mapping-row"));
  });
}

async function testPush(uid, button) {
  if (button) button.disabled = true;
  setStatus(`正在推送 UID ${uid} 的最近一条微博…`);
  try {
    const result = await bridge.apiPost("test-push", { uid });
    setStatus(`${result.message || "推送测试完成"}${result.preview ? `（${result.preview.created_at || ""}）` : ""}`, result.pushed ? "success" : "warning");
  } catch (error) {
    setStatus(`推送测试失败：${error.message}`, "error");
  } finally {
    if (button) button.disabled = false;
  }
}

function renderMonitors() {
  const list = document.querySelector("#monitor-list");
  const empty = document.querySelector("#monitor-empty");
  list.replaceChildren();
  monitorUrls.forEach((url) => {
    const basicAccount = toAccountOption(url);
    const account = basicAccount
      ? monitoredAccounts.find((item) => item.uid === basicAccount.uid) || basicAccount
      : null;
    const item = document.createElement("span");
    item.className = "monitor-chip";
    item.append(createAccountAvatar(account?.avatar_url));
    const details = document.createElement("span");
    details.className = "monitor-details";
    const name = document.createElement("strong");
    name.textContent = account?.screen_name || account?.label || url;
    const meta = document.createElement("small");
    const latestAt = account?.latest_post_at || "";
    meta.textContent = account
      ? (latestAt ? `最近微博 ${latestAt} · UID ${account.uid}` : `UID ${account.uid}`)
      : url;
    details.append(name, meta);
    const actions = document.createElement("span");
    actions.className = "monitor-actions";
    const testButton = document.createElement("button");
    testButton.type = "button";
    testButton.className = "test-push";
    testButton.textContent = "推送测试";
    testButton.disabled = !account?.uid;
    if (!account?.uid) testButton.title = "待首次抓取解析出 UID 后可用";
    testButton.addEventListener("click", () => testPush(account?.uid || "", testButton));
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "remove-chip";
    remove.textContent = "×";
    remove.setAttribute("aria-label", `移除 ${url}`);
    remove.addEventListener("click", () => {
      monitorUrls = monitorUrls.filter((item) => item !== url);
      rebuildMonitoredAccounts();
      renderMonitors();
      refreshAccountSelectors();
    });
    actions.append(testButton, remove);
    item.append(details, actions);
    list.append(item);
  });
  empty.hidden = monitorUrls.length > 0;
}

function addMonitor() {
  const input = document.querySelector("#monitor-input");
  const raw = input.value.trim();
  if (!raw) return;
  if (monitorUrls.includes(raw)) {
    setStatus("该监控博主已在列表中。", "error");
    return;
  }
  monitorUrls.push(raw);
  rebuildMonitoredAccounts();
  input.value = "";
  renderMonitors();
  refreshAccountSelectors();
}

function updateEmptyState() {
  emptyState.hidden = rowsElement.children.length > 0;
}

function addRow(data = {}) {
  const fragment = template.content.cloneNode(true);
  const row = fragment.querySelector(".mapping-row");
  row.querySelector(".session-id").value = data.session_id || "";
  row.querySelector(".mode").value = data.mode || "all";
  setAccountOptions(row.querySelector(".uid-checklist"), data.uids || []);
  const defaultDeliveries = row.querySelector(".mode").value === "all";
  row.querySelector(".receive-hotsearch").checked = data.receive_hotsearch ?? defaultDeliveries;
  row.querySelector(".receive-daily-summary").checked = data.receive_daily_summary ?? defaultDeliveries;
  row.querySelector(".mode").addEventListener("change", () => updateRowMode(row));
  row.querySelector(".remove").addEventListener("click", () => {
    row.remove();
    updateEmptyState();
  });
  rowsElement.append(fragment);
  updateRowMode(rowsElement.lastElementChild);
  updateEmptyState();
}

function readRows() {
  return [...rowsElement.querySelectorAll(".mapping-row")].map((row) => ({
    session_id: row.querySelector(".session-id").value.trim(),
    mode: row.querySelector(".mode").value,
    uids: [...row.querySelectorAll(".uid-checklist input:checked")].map((input) => input.value),
    receive_hotsearch: row.querySelector(".receive-hotsearch").checked,
    receive_daily_summary: row.querySelector(".receive-daily-summary").checked,
  }));
}

function renderInvalidRows(invalidRows) {
  const section = document.querySelector("#invalid-section");
  const list = document.querySelector("#invalid-list");
  section.hidden = invalidRows.length === 0;
  list.replaceChildren();
  invalidRows.forEach((row) => {
    const item = document.createElement("div");
    item.className = "invalid-row";
    item.innerHTML = `<code></code><span></span>`;
    item.querySelector("code").textContent = row.raw || "（空白行）";
    item.querySelector("span").textContent = row.error;
    list.append(item);
  });
}

function renderPushStatistics(days) {
  statisticsDays = Array.isArray(days) ? days : [];
  if (!statisticsDays.some((day) => day.date === selectedStatisticsDate)) {
    selectedStatisticsDate = statisticsDays.length ? statisticsDays[statisticsDays.length - 1].date : "";
  }
  const selectedDay = statisticsDays.find((day) => day.date === selectedStatisticsDate) || { total: 0, hourly: [], accounts: [] };
  document.querySelector("#stats-total").textContent = `${selectedDay.date || "今日"} ${selectedDay.total || 0} 条`;

  const dayButtons = document.querySelector("#stats-days");
  dayButtons.replaceChildren(...statisticsDays.map((day) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `stats-day${day.date === selectedStatisticsDate ? " is-active" : ""}`;
    button.textContent = `${day.date.slice(5)} · ${day.total} 条`;
    button.addEventListener("click", () => { selectedStatisticsDate = day.date; renderPushStatistics(statisticsDays); });
    return button;
  }));

  const maximum = Math.max(...(selectedDay.hourly || []), 1);
  const chart = document.querySelector("#hourly-chart");
  chart.replaceChildren(...Array.from({ length: 24 }, (_, hour) => {
    const item = document.createElement("div");
    item.className = "hour-bar";
    item.title = `${String(hour).padStart(2, "0")}:00 · ${(selectedDay.hourly || [])[hour] || 0} 条`;
    const value = document.createElement("span");
    value.style.height = `${(((selectedDay.hourly || [])[hour] || 0) / maximum) * 100}%`;
    const label = document.createElement("small");
    label.textContent = hour % 3 === 0 ? String(hour).padStart(2, "0") : "";
    item.append(value, label);
    return item;
  }));

  const ranking = document.querySelector("#account-ranking");
  const accounts = (selectedDay.accounts || []).slice(0, 5);
  ranking.replaceChildren(...accounts.map((account, index) => {
    const item = document.createElement("li");
    item.innerHTML = `<span class="rank">${index + 1}</span><span class="account-name"></span><strong>${account.count} 条</strong>`;
    item.querySelector(".account-name").textContent = account.username;
    return item;
  }));
  document.querySelector("#ranking-empty").hidden = accounts.length > 0;
}

async function load() {
  try {
    await bridge.ready();
    const data = await bridge.apiGet("subscription-mappings");
    monitorUrls = data.monitor_urls || [];
    monitoredAccounts = data.monitored_accounts || monitorUrls.map(toAccountOption).filter(Boolean);
    renderRuntimeStatus(data.runtime_status);
    renderMonitors();
    (data.rows || []).forEach(addRow);
    invalidRows = data.invalid_rows || [];
    renderInvalidRows(invalidRows);
    updateEmptyState();
    try {
      renderCookieSettings(await bridge.apiGet("cookie-settings"));
    } catch (error) {
      // Cookie 数据加载失败不影响订阅分组管理。
    }
    try {
      const statistics = await bridge.apiGet("push-statistics");
      renderPushStatistics(statistics.days);
    } catch (error) {
      renderPushStatistics([]);
    }
  } catch (error) {
    setStatus(`加载失败：${error.message}`, "error");
  }
}

async function refreshRuntimeStatus() {
  try {
    renderRuntimeStatus(await bridge.apiGet("runtime-status"));
  } catch (error) {
    // 状态刷新失败不影响订阅配置页面的使用。
  }
}

document.querySelector("#add-row").addEventListener("click", () => addRow({ mode: "all" }));
document.querySelector("#add-monitor").addEventListener("click", addMonitor);
document.querySelector("#monitor-input").addEventListener("keydown", (event) => {
  if (event.key === "Enter") { event.preventDefault(); addMonitor(); }
});
cookieParseButton.addEventListener("click", () => submitCookie("parse"));
cookieSaveButton.addEventListener("click", () => submitCookie("save"));
saveButton.addEventListener("click", async () => {
  if (invalidRows.length && !window.confirm("存在需要修复的旧配置。继续保存会移除这些旧记录；确定已不再需要它们吗？")) {
    return;
  }
  const rows = readRows();
  const mappedRowIndex = rows.findIndex((row) => /:\s*\*\s*$/.test(row.session_id));
  if (mappedRowIndex >= 0) {
    setStatus(`第 ${mappedRowIndex + 1} 行似乎粘贴了“会话 ID: *”。这里只填写 /weibo_umo 返回的完整会话 ID；接收范围请使用旁边的选择框。`, "error");
    return;
  }
  saveButton.disabled = true;
  setStatus("正在保存…");
  try {
    const result = await bridge.apiPost("subscription-mappings", { rows, monitor_urls: monitorUrls });
    const readiness = result.runtime_status && result.runtime_status.weibo_readiness;
    if (result.runtime_status) renderRuntimeStatus(result.runtime_status);
    if (readiness && readiness.state !== "ready") {
      setStatus(`已保存 ${result.rows.length} 个会话配置，但微博动态推送${readiness.label || "尚未就绪"}。请查看上方原因。`, "warning");
    } else {
      setStatus(`已保存 ${result.rows.length} 个会话配置。`, "success");
    }
    monitorUrls = result.monitor_urls || monitorUrls;
    if (Array.isArray(result.monitored_accounts)) monitoredAccounts = result.monitored_accounts;
    rebuildMonitoredAccounts();
    renderMonitors();
    refreshAccountSelectors();
    invalidRows = [];
    renderInvalidRows([]);
  } catch (error) {
    setStatus(`保存失败：${error.message}`, "error");
  } finally {
    saveButton.disabled = false;
  }
});

exportButton.addEventListener("click", async () => {
  exportButton.disabled = true;
  setStatus("正在生成配置备份命令…");
  try {
    const result = await bridge.apiGet("config-export");
    if (!result.command) throw new Error("服务端未返回导入命令");
    await copyText(result.command);
    setStatus("配置备份命令已复制。请将它粘贴到新配置的插件会话中执行，以恢复配置。", "success");
  } catch (error) {
    setStatus(`配置备份复制失败：${error.message}`, "error");
  } finally {
    exportButton.disabled = false;
  }
});

load();
setInterval(refreshRuntimeStatus, 30000);
setInterval(refreshCookieSettings, 60000);
setInterval(refreshMonitoredAccounts, 60000);
