const API_BASE = "https://polished-king-9c0b.kabocha2110.workers.dev";
const PAGE_SIZE = 40;
const MAX_PARALLEL = 4;

let currentMode = "studio";
let isFetching = false;
let cancelRequested = false;
let currentAbortController = null;
let progressState = { pct: 0, pagesDone: 0, activeTasks: 0, completedTasks: 0, totalTasks: 0 };

const createEmptyData = (mode = "studio") => ({
  mode,
  meta: {},
  projects: [],
  comments: [],
  managers: [],
  curators: [],
  activity: [],
  user_projects: [],
  user_favorites: [],
  user_followers: [],
  user_following: [],
  user_studios: []
});

let fetchedData = createEmptyData("studio");

const $ = id => document.getElementById(id);
const $$ = s => document.querySelectorAll(s);

const parseTarget = (str, mode) => {
  const s = str.trim();
  if (!s) return null;
  if (mode === "studio") {
    const m = s.match(/studios\/(\d+)/) || s.match(/^(\d+)$/);
    return m ? m[1] : null;
  } else {
    const m = s.match(/users\/([A-Za-z0-9_-]+)/) || s.match(/^([A-Za-z0-9_-]+)$/);
    return m ? m[1] : null;
  }
};

function setMode(mode) {
  currentMode = mode;
  const radio = document.querySelector(`input[name="extractMode"][value="${mode}"]`);
  if (radio) radio.checked = true;

  if (mode === "studio") {
    $("targetInputLabel").innerText = "スタジオID または URL:";
    $("targetInput").placeholder = "例: 32832822 または URL";
    $("studioOptionsBox").classList.remove("hidden");
    $("studioOptionsBox").classList.add("flex");
    $("userOptionsBox").classList.add("hidden");
    $("userOptionsBox").classList.remove("flex");

    $$(".studio-tab").forEach(el => el.classList.remove("hidden"));
    $$(".user-tab").forEach(el => el.classList.add("hidden"));
    $("summaryStudioStats").classList.remove("hidden");
    $("summaryStudioStats").classList.add("grid");
    $("summaryUserStats").classList.add("hidden");
    $("summaryUserStats").classList.remove("grid");
    $("summaryStudioDetail").classList.remove("hidden");
    $("summaryUserDetail").classList.add("hidden");
  } else {
    $("targetInputLabel").innerText = "ユーザー名 または URL:";
    $("targetInput").placeholder = "例: ScratchCat または URL";
    $("studioOptionsBox").classList.add("hidden");
    $("studioOptionsBox").classList.remove("flex");
    $("userOptionsBox").classList.remove("hidden");
    $("userOptionsBox").classList.add("flex");

    $$(".studio-tab").forEach(el => el.classList.add("hidden"));
    $$(".user-tab").forEach(el => el.classList.remove("hidden"));
    $("summaryStudioStats").classList.add("hidden");
    $("summaryStudioStats").classList.remove("grid");
    $("summaryUserStats").classList.remove("hidden");
    $("summaryUserStats").classList.add("grid");
    $("summaryStudioDetail").classList.add("hidden");
    $("summaryUserDetail").classList.remove("hidden");
  }
  switchTab("summary");
}

const switchTab = name => {
  $$(".win-tab-btn").forEach(b => b.classList.toggle("active", b.id === `tab-${name}`));
  $$(".tab-view").forEach(v => v.classList.toggle("hidden", v.id !== `view-${name}`));
};

const setProgress = (pct, text) => {
  const p = Math.min(100, Math.max(0, pct));
  progressState.pct = p;
  $("retroProgressBar").style.width = `${p}%`;
  $("progressPercentText").innerText = `${Math.round(p)}%`;
  $("progressStatusText").innerText = `状態: ${text}`;
  $("statusBarText").innerText = text;
};

const updateLiveProgress = () => {
  if (cancelRequested) return;
  const { completedTasks, totalTasks, pagesDone } = progressState;
  const base = totalTasks > 0 ? (completedTasks / totalTasks) * 75 : 0;
  const incremental = Math.min(15, pagesDone * 1.5);
  const pct = Math.min(95, 10 + base + incremental);
  const count = getTotalItemCount();
  setProgress(pct, `データ取得中... (取得済み: ${count}件 / ${pagesDone}ページ)`);
};

const cancelFetch = () => {
  if (!isFetching) return;
  cancelRequested = true;
  if (currentAbortController) currentAbortController.abort();
  setProgress(progressState.pct, "中止要求を送信中...");
};

const resetForm = () => {
  $("targetInput").value = "";
  setProgress(0, "準備完了");
};

const abortableSleep = (ms, signal) => new Promise((resolve, reject) => {
  if (signal?.aborted) return reject(new DOMException("Aborted", "AbortError"));
  const timer = setTimeout(() => {
    signal?.removeEventListener("abort", onAbort);
    resolve();
  }, ms);
  const onAbort = () => {
    clearTimeout(timer);
    reject(new DOMException("Aborted", "AbortError"));
  };
  signal?.addEventListener("abort", onAbort, { once: true });
});

async function fetchPage(endpoint, offset, dateLimit = "", retries = 3, delay = 1000) {
  if (cancelRequested) return null;
  const signal = currentAbortController?.signal;
  let url = `${API_BASE}${endpoint}?limit=${PAGE_SIZE}`;
  if (dateLimit) url += `&dateLimit=${encodeURIComponent(dateLimit)}`;
  else url += `&offset=${offset}`;

  for (let i = 0; i <= retries; i++) {
    try {
      const res = await fetch(url, { signal });
      if (!res.ok) throw Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (err) {
      if (err.name === "AbortError" || cancelRequested) return null;
      if (i === retries) return null;
      try {
        await abortableSleep(delay * Math.pow(2, i), signal);
      } catch {
        return null;
      }
    }
  }
  return null;
}

function appendItems(type, items) {
  if (!items || !items.length) return;
  if (type === "projects") {
    items.forEach(p => {
      if (!fetchedData.projects.some(e => e.id === p.id)) {
        fetchedData.projects.push({
          id: p.id,
          title: p.title || "",
          url: `https://scratch.mit.edu/projects/${encodeURIComponent(p.id)}/`,
          actor: p.username || ""
        });
      }
    });
  } else if (type === "comments") {
    items.forEach(c => {
      const dt = c.datetime_created ? new Date(c.datetime_created).toLocaleString() : "";
      const auth = c.author ? c.author.username : "匿名";
      const ct = c.content || "";
      if (!fetchedData.comments.some(e => e.username === auth && e.content === ct && e.datetime === dt)) {
        fetchedData.comments.push({ username: auth, content: ct, datetime: dt });
      }
    });
  } else if (type === "managers" || type === "curators") {
    items.forEach(m => {
      if (m.username && !fetchedData[type].includes(m.username)) {
        fetchedData[type].push(m.username);
      }
    });
  } else if (type === "activity") {
    items.forEach(a => {
      const act = a.actor_username || (a.actor ? a.actor.username : "");
      const rec = a.recipient_username || (a.recipient ? a.recipient.username : "");
      const proj = a.project_title || a.title || "";
      const ty = a.type || "";
      let t = proj;
      if (!t && rec) t = `対象: ${rec}`;
      if (!t) {
        if (ty === "updatestudio") t = "スタジオ設定（タイトル/説明/画像など）";
        else if (ty === "becomecurator") t = `キュレーター参加: ${act}`;
        else if (ty === "becomeownerstudio") t = `マネージャー昇格: ${act}`;
        else t = "その他スタジオ操作";
      }
      const dt = a.datetime_created ? new Date(a.datetime_created).toLocaleString() : "";
      if (!fetchedData.activity.some(e => e.type === ty && e.actor === act && e.title === t && e.datetime === dt)) {
        fetchedData.activity.push({ type: ty, actor: act, title: t, datetime: dt });
      }
    });
  } else if (type === "user_projects") {
    items.forEach(p => {
      if (!fetchedData.user_projects.some(e => e.id === p.id)) {
        const stats = p.stats || {};
        fetchedData.user_projects.push({
          id: p.id,
          title: p.title || "",
          views: stats.views ?? 0,
          loves: stats.loves ?? 0,
          favorites: stats.favorites ?? 0,
          url: `https://scratch.mit.edu/projects/${encodeURIComponent(p.id)}/`
        });
      }
    });
  } else if (type === "user_favorites") {
    items.forEach(p => {
      if (!fetchedData.user_favorites.some(e => e.id === p.id)) {
        fetchedData.user_favorites.push({
          id: p.id,
          title: p.title || "",
          author: p.author ? p.author.username : "",
          url: `https://scratch.mit.edu/projects/${encodeURIComponent(p.id)}/`
        });
      }
    });
  } else if (type === "user_followers" || type === "user_following") {
    items.forEach(u => {
      if (u.username && !fetchedData[type].some(e => e.username === u.username)) {
        fetchedData[type].push({
          id: u.id ?? "",
          username: u.username,
          country: u.profile?.country || "",
          url: `https://scratch.mit.edu/users/${encodeURIComponent(u.username)}/`
        });
      }
    });
  } else if (type === "user_studios") {
    items.forEach(s => {
      if (!fetchedData.user_studios.some(e => e.id === s.id)) {
        fetchedData.user_studios.push({
          id: s.id,
          title: s.title || "",
          owner: s.owner || "",
          url: `https://scratch.mit.edu/studios/${encodeURIComponent(s.id)}/`
        });
      }
    });
  }
}

function getEndpointForType(type, targetId) {
  const encTarget = encodeURIComponent(targetId);
  const map = {
    projects: `/studios/${encTarget}/projects`,
    comments: `/studios/${encTarget}/comments`,
    managers: `/studios/${encTarget}/managers`,
    curators: `/studios/${encTarget}/curators`,
    activity: `/studios/${encTarget}/activity`,
    user_projects: `/users/${encTarget}/projects`,
    user_favorites: `/users/${encTarget}/favorites`,
    user_followers: `/users/${encTarget}/followers`,
    user_following: `/users/${encTarget}/following`,
    user_studios: `/users/${encTarget}/studios/curate`
  };
  return map[type];
}

async function fetchAllPages(type, targetId) {
  const endpoint = getEndpointForType(type, targetId);
  let finished = false;

  if (type === "activity") {
    let dateLimit = "";
    while (!finished && !cancelRequested) {
      const prevCount = fetchedData.activity.length;
      const items = await fetchPage(endpoint, 0, dateLimit);
      if (cancelRequested || items === null) break;
      progressState.pagesDone++;
      if (!items.length) {
        finished = true;
        break;
      }
      appendItems("activity", items);
      updateLiveProgress();
      if (items.length < PAGE_SIZE) {
        finished = true;
        break;
      }
      const lastItem = items[items.length - 1];
      dateLimit = lastItem.datetime_created || lastItem.datetime || "";
      if (fetchedData.activity.length === prevCount || !dateLimit) {
        finished = true;
        break;
      }
    }
  } else {
    let nextOffset = 0;
    while (!finished && !cancelRequested) {
      const offsets = Array.from({ length: MAX_PARALLEL }, (_, i) => nextOffset + i * PAGE_SIZE);
      const prevCount = fetchedData[type] ? fetchedData[type].length : 0;
      const results = await Promise.all(offsets.map(o => fetchPage(endpoint, o)));
      if (cancelRequested) break;

      let receivedAny = false;
      let hasFailed = false;
      for (const items of results) {
        if (items === null) {
          hasFailed = true;
          continue;
        }
        progressState.pagesDone++;
        if (!items.length) {
          finished = true;
          continue;
        }
        receivedAny = true;
        appendItems(type, items);
        if (items.length < PAGE_SIZE) finished = true;
      }
      updateLiveProgress();
      const currCount = fetchedData[type] ? fetchedData[type].length : 0;
      if (!receivedAny || (!hasFailed && type !== "managers" && type !== "curators" && currCount === prevCount)) {
        finished = true;
        break;
      }
      nextOffset += MAX_PARALLEL * PAGE_SIZE;
    }
  }
  progressState.completedTasks++;
  updateLiveProgress();
}

async function startExtraction() {
  if (isFetching) return;
  const rawInput = $("targetInput").value.trim();

  // URLからモードを自動判定
  if (/studios\/\d+/.test(rawInput) && currentMode !== "studio") setMode("studio");
  else if (/users\/[A-Za-z0-9_-]+/.test(rawInput) && currentMode !== "user") setMode("user");

  const targetId = parseTarget(rawInput, currentMode);
  if (!targetId) {
    return alert(currentMode === "studio"
      ? "エラー: 有効なスタジオIDまたはURLを入力してください。"
      : "エラー: 有効なユーザー名またはURLを入力してください。");
  }

  let tasks = [];
  if (currentMode === "studio") {
    if ($("chkProjects").checked) tasks.push("projects");
    if ($("chkComments").checked) tasks.push("comments");
    if ($("chkMembers").checked) tasks.push("managers", "curators");
    if ($("chkActivity").checked) tasks.push("activity");
  } else {
    if ($("chkUserProjects").checked) tasks.push("user_projects");
    if ($("chkUserFavorites").checked) tasks.push("user_favorites");
    if ($("chkUserFollowers").checked) tasks.push("user_followers");
    if ($("chkUserFollowing").checked) tasks.push("user_following");
    if ($("chkUserStudios").checked) tasks.push("user_studios");
  }

  if (!tasks.length) return alert("エラー: 取得項目を1つ以上選択してください。");

  isFetching = true;
  cancelRequested = false;
  currentAbortController = new AbortController();
  progressState = { pct: 5, pagesDone: 0, activeTasks: tasks.length, completedTasks: 0, totalTasks: tasks.length };

  $("fetchBtn").disabled = true;
  $("cancelBtn").classList.remove("hidden");
  fetchedData = createEmptyData(currentMode);

  try {
    setProgress(5, "メタデータ取得中...");
    const metaEndpoint = currentMode === "studio"
      ? `/studios/${encodeURIComponent(targetId)}`
      : `/users/${encodeURIComponent(targetId)}`;
    const metaRes = await fetch(`${API_BASE}${metaEndpoint}`, { signal: currentAbortController.signal });
    if (!metaRes.ok) throw Error(`HTTP ${metaRes.status}`);
    const meta = await metaRes.json();

    if (currentMode === "studio") {
      fetchedData.meta = {
        id: String(meta.id || targetId),
        fetchedAt: new Date().toISOString(),
        title: meta.title || "無題",
        owner: meta.owner || "不明",
        description: meta.description || ""
      };
    } else {
      fetchedData.meta = {
        id: String(meta.id || ""),
        username: meta.username || targetId,
        fetchedAt: new Date().toISOString(),
        joined: meta.history?.joined || "",
        country: meta.profile?.country || "不明",
        bio: meta.profile?.bio || "",
        status: meta.profile?.status || "",
        scratchteam: Boolean(meta.scratchteam)
      };
    }

    setProgress(10, "データ並列取得を開始...");
    await Promise.all(tasks.map(type => fetchAllPages(type, targetId)));

    if (cancelRequested) {
      setProgress(progressState.pct, "中断されました（取得済みデータのみ表示）。");
    } else {
      setProgress(100, "データ取得完了！");
    }
    renderUI();
  } catch (e) {
    if (e.name === "AbortError" || cancelRequested) {
      setProgress(progressState.pct, "中断されました。");
      if (fetchedData.meta && (fetchedData.meta.id || fetchedData.meta.username)) renderUI();
    } else {
      console.error(e);
      alert(`エラー: ${e.message}`);
      setProgress(0, "エラー発生");
    }
  } finally {
    isFetching = false;
    currentAbortController = null;
    $("fetchBtn").disabled = false;
    $("cancelBtn").classList.add("hidden");
  }
}

function getTotalItemCount() {
  if (fetchedData.mode === "studio") {
    return fetchedData.projects.length + fetchedData.comments.length + fetchedData.managers.length + fetchedData.curators.length + fetchedData.activity.length;
  }
  return fetchedData.user_projects.length + fetchedData.user_favorites.length + fetchedData.user_followers.length + fetchedData.user_following.length + fetchedData.user_studios.length;
}

function hasLoadedData() {
  return Boolean(fetchedData.meta && (fetchedData.meta.id || fetchedData.meta.username));
}

function handleMenuExport() {
  if (!hasLoadedData()) {
    alert("先にスタジオまたはアカウントのデータを取得してください。");
    return;
  }
  downloadCombinedCsv();
}

function renderUI() {
  ["btnExportJson", "btnExportCsv", "btnCopyClipboard", "btnFindExpress"].forEach(id => ($(id).disabled = false));
  $("statusBarCount").innerText = `Items: ${getTotalItemCount()}`;

  if (fetchedData.mode === "studio") {
    $("targetBadge").innerText = `Studio ID: ${fetchedData.meta.id}`;
    $("targetBadge").classList.remove("hidden");
    $("windowTitleText").innerText = `Scratch Data Extractor - [Studio: ${fetchedData.meta.title}]`;

    $("tab-projects").innerText = `プロジェクト (${fetchedData.projects.length})`;
    $("tab-comments").innerText = `コメント (${fetchedData.comments.length})`;
    $("tab-members").innerText = `メンバー (${fetchedData.managers.length + fetchedData.curators.length})`;
    $("tab-activity").innerText = `活動内容 (${fetchedData.activity.length})`;

    ["Projects", "Comments", "Activity"].forEach(k => ($(`stat${k}`).innerText = fetchedData[k.toLowerCase()].length));
    $("statMembers").innerText = `${fetchedData.managers.length} / ${fetchedData.curators.length}`;
    ["Title", "Owner", "Id"].forEach(k => ($(`meta${k}`).innerText = fetchedData.meta[k.toLowerCase()]));
    $("metaTime").innerText = new Date(fetchedData.meta.fetchedAt).toLocaleString();
    $("metaDesc").innerText = fetchedData.meta.description || "(説明なし)";

    $("tableProjectsBody").innerHTML = fetchedData.projects.length
      ? fetchedData.projects.map(p => `<tr><td>${esc(p.id)}</td><td class="font-semibold">${esc(p.title)}</td><td>${esc(p.actor)}</td><td class="text-center"><a href="${esc(p.url)}" target="_blank" rel="noopener noreferrer" class="text-blue-800 underline">開く</a></td></tr>`).join("")
      : `<tr><td colspan="4" class="text-center text-gray-500 py-4">データなし</td></tr>`;

    $("tableCommentsBody").innerHTML = fetchedData.comments.length
      ? fetchedData.comments.map(c => `<tr><td class="font-bold comment-author">${esc(c.username)}</td><td class="whitespace-pre-wrap">${esc(c.content)}</td><td class="text-gray-500">${esc(c.datetime)}</td></tr>`).join("")
      : `<tr><td colspan="3" class="text-center text-gray-500 py-4">データなし</td></tr>`;

    $("cntManagers").innerText = `${fetchedData.managers.length}名`;
    $("cntCurators").innerText = `${fetchedData.curators.length}名`;
    $("listManagers").innerHTML = fetchedData.managers.length ? fetchedData.managers.map(m => `<div>• ${esc(m)}</div>`).join("") : `<div class="text-gray-400">なし</div>`;
    $("listCurators").innerHTML = fetchedData.curators.length ? fetchedData.curators.map(c => `<div>• ${esc(c)}</div>`).join("") : `<div class="text-gray-400">なし</div>`;

    $("tableActivityBody").innerHTML = fetchedData.activity.length
      ? fetchedData.activity.map(a => `<tr><td class="font-mono bg-gray-100">${esc(a.type)}</td><td class="font-semibold">${esc(a.actor)}</td><td>${esc(a.title)}</td><td class="text-gray-500">${esc(a.datetime)}</td></tr>`).join("")
      : `<tr><td colspan="4" class="text-center text-gray-500 py-4">データなし</td></tr>`;
  } else {
    $("targetBadge").innerText = `User: ${fetchedData.meta.username}`;
    $("targetBadge").classList.remove("hidden");
    $("windowTitleText").innerText = `Scratch Data Extractor - [User: ${fetchedData.meta.username}]`;

    $("tab-user-projects").innerText = `共有作品 (${fetchedData.user_projects.length})`;
    $("tab-user-favorites").innerText = `お気に入り (${fetchedData.user_favorites.length})`;
    $("tab-user-followers").innerText = `フォロワー (${fetchedData.user_followers.length})`;
    $("tab-user-following").innerText = `フォロー中 (${fetchedData.user_following.length})`;
    $("tab-user-studios").innerText = `スタジオ (${fetchedData.user_studios.length})`;

    $("statUserProjects").innerText = fetchedData.user_projects.length;
    $("statUserFavorites").innerText = fetchedData.user_favorites.length;
    $("statUserFollowers").innerText = fetchedData.user_followers.length;
    $("statUserFollowing").innerText = fetchedData.user_following.length;
    $("statUserStudios").innerText = fetchedData.user_studios.length;

    $("userMetaName").innerText = fetchedData.meta.username || "-";
    $("userMetaId").innerText = fetchedData.meta.id || "-";
    $("userMetaJoined").innerText = fetchedData.meta.joined ? new Date(fetchedData.meta.joined).toLocaleString() : "-";
    $("userMetaCountry").innerText = fetchedData.meta.country || "-";
    $("userMetaTime").innerText = new Date(fetchedData.meta.fetchedAt).toLocaleString();
    $("userMetaTeam").innerText = fetchedData.meta.scratchteam ? "はい" : "いいえ";
    $("userMetaBio").innerText = fetchedData.meta.bio || "(なし)";
    $("userMetaStatus").innerText = fetchedData.meta.status || "(なし)";

    $("tableUserProjectsBody").innerHTML = fetchedData.user_projects.length
      ? fetchedData.user_projects.map(p => `<tr><td>${esc(p.id)}</td><td class="font-semibold">${esc(p.title)}</td><td>${esc(p.views)}</td><td>${esc(p.loves)}</td><td>${esc(p.favorites)}</td><td class="text-center"><a href="${esc(p.url)}" target="_blank" rel="noopener noreferrer" class="text-blue-800 underline">開く</a></td></tr>`).join("")
      : `<tr><td colspan="6" class="text-center text-gray-500 py-4">データなし</td></tr>`;

    $("tableUserFavoritesBody").innerHTML = fetchedData.user_favorites.length
      ? fetchedData.user_favorites.map(p => `<tr><td>${esc(p.id)}</td><td class="font-semibold">${esc(p.title)}</td><td>${esc(p.author)}</td><td class="text-center"><a href="${esc(p.url)}" target="_blank" rel="noopener noreferrer" class="text-blue-800 underline">開く</a></td></tr>`).join("")
      : `<tr><td colspan="4" class="text-center text-gray-500 py-4">データなし</td></tr>`;

    $("tableUserFollowersBody").innerHTML = fetchedData.user_followers.length
      ? fetchedData.user_followers.map(u => `<tr><td>${esc(u.id)}</td><td class="font-semibold">${esc(u.username)}</td><td>${esc(u.country)}</td><td class="text-center"><a href="${esc(u.url)}" target="_blank" rel="noopener noreferrer" class="text-blue-800 underline">開く</a></td></tr>`).join("")
      : `<tr><td colspan="4" class="text-center text-gray-500 py-4">データなし</td></tr>`;

    $("tableUserFollowingBody").innerHTML = fetchedData.user_following.length
      ? fetchedData.user_following.map(u => `<tr><td>${esc(u.id)}</td><td class="font-semibold">${esc(u.username)}</td><td>${esc(u.country)}</td><td class="text-center"><a href="${esc(u.url)}" target="_blank" rel="noopener noreferrer" class="text-blue-800 underline">開く</a></td></tr>`).join("")
      : `<tr><td colspan="4" class="text-center text-gray-500 py-4">データなし</td></tr>`;

    $("tableUserStudiosBody").innerHTML = fetchedData.user_studios.length
      ? fetchedData.user_studios.map(s => `<tr><td>${esc(s.id)}</td><td class="font-semibold">${esc(s.title)}</td><td>${esc(s.owner)}</td><td class="text-center"><a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer" class="text-blue-800 underline">開く</a></td></tr>`).join("")
      : `<tr><td colspan="4" class="text-center text-gray-500 py-4">データなし</td></tr>`;
  }
}

const esc = s => s != null ? String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;") : "";

// CSVインジェクション対策（先頭が = + - @ \t \r の場合は ' を付与）
const escCsv = v => {
  if (v == null) return '""';
  let str = String(v);
  if (/^[=+\-@\t\r]/.test(str)) str = `'${str}`;
  return `"${str.replace(/"/g, '""')}"`;
};

const getExportPrefix = () => fetchedData.mode === "studio"
  ? `studio_${fetchedData.meta.id}`
  : `user_${fetchedData.meta.username}`;

const dl = (b, f) => {
  const url = URL.createObjectURL(b);
  const a = document.createElement("a");
  a.href = url;
  a.download = f;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

const downloadJson = () => dl(new Blob([JSON.stringify(fetchedData, null, 2)], { type: "application/json" }), `${getExportPrefix()}_data.json`);
const copyJsonToClipboard = () => navigator.clipboard.writeText(JSON.stringify(fetchedData, null, 2)).then(() => alert("JSONをコピーしました！"));

function downloadCombinedCsv() {
  if (!hasLoadedData()) return;
  const c = ["\uFEFF"];
  if (fetchedData.mode === "studio") {
    c.push("--- スタジオ情報 ---", `ID,${escCsv(fetchedData.meta.id)}`, `タイトル,${escCsv(fetchedData.meta.title)}`, `オーナー,${escCsv(fetchedData.meta.owner)}`, `取得日時,${escCsv(fetchedData.meta.fetchedAt)}\n`);
    c.push("--- プロジェクト一覧 ---", "ID,タイトル,URL,追加者");
    fetchedData.projects.forEach(p => c.push(`${escCsv(p.id)},${escCsv(p.title)},${escCsv(p.url)},${escCsv(p.actor)}`));
    c.push("\n--- コメント一覧 ---", "投稿者,内容,日時");
    fetchedData.comments.forEach(co => c.push(`${escCsv(co.username)},${escCsv(co.content)},${escCsv(co.datetime)}`));
    c.push("\n--- マネージャー ---", fetchedData.managers.map(escCsv).join(","), "--- キュレーター ---", fetchedData.curators.map(escCsv).join(","), "\n--- 活動履歴 ---", "操作種別,実行者,対象タイトル,日時");
    fetchedData.activity.forEach(a => c.push(`${escCsv(a.type)},${escCsv(a.actor)},${escCsv(a.title)},${escCsv(a.datetime)}`));
  } else {
    c.push("--- アカウント情報 ---", `ユーザー名,${escCsv(fetchedData.meta.username)}`, `ユーザーID,${escCsv(fetchedData.meta.id)}`, `登録日,${escCsv(fetchedData.meta.joined)}`, `国,${escCsv(fetchedData.meta.country)}`, `取得日時,${escCsv(fetchedData.meta.fetchedAt)}\n`);
    c.push("--- 共有作品一覧 ---", "ID,タイトル,参照数,好き,お気に入り,URL");
    fetchedData.user_projects.forEach(p => c.push(`${escCsv(p.id)},${escCsv(p.title)},${escCsv(p.views)},${escCsv(p.loves)},${escCsv(p.favorites)},${escCsv(p.url)}`));
    c.push("\n--- お気に入り一覧 ---", "ID,タイトル,制作者,URL");
    fetchedData.user_favorites.forEach(p => c.push(`${escCsv(p.id)},${escCsv(p.title)},${escCsv(p.author)},${escCsv(p.url)}`));
    c.push("\n--- フォロワー一覧 ---", "ID,ユーザー名,国,URL");
    fetchedData.user_followers.forEach(u => c.push(`${escCsv(u.id)},${escCsv(u.username)},${escCsv(u.country)},${escCsv(u.url)}`));
    c.push("\n--- フォロー中一覧 ---", "ID,ユーザー名,国,URL");
    fetchedData.user_following.forEach(u => c.push(`${escCsv(u.id)},${escCsv(u.username)},${escCsv(u.country)},${escCsv(u.url)}`));
    c.push("\n--- 所属スタジオ一覧 ---", "ID,スタジオ名,オーナー,URL");
    fetchedData.user_studios.forEach(s => c.push(`${escCsv(s.id)},${escCsv(s.title)},${escCsv(s.owner)},${escCsv(s.url)}`));
  }
  dl(new Blob([c.join("\n")], { type: "text/csv;charset=utf-8;" }), `${getExportPrefix()}_combined.csv`);
}

function downloadSectionCsv(sec) {
  if (!hasLoadedData()) return;
  const c = ["\uFEFF"];
  if (sec === "projects") {
    c.push("ID,タイトル,URL,追加者");
    fetchedData.projects.forEach(p => c.push(`${escCsv(p.id)},${escCsv(p.title)},${escCsv(p.url)},${escCsv(p.actor)}`));
  } else if (sec === "comments") {
    c.push("投稿者,内容,日時");
    fetchedData.comments.forEach(co => c.push(`${escCsv(co.username)},${escCsv(co.content)},${escCsv(co.datetime)}`));
  } else if (sec === "activity") {
    c.push("操作種別,実行者,タイトル,日時");
    fetchedData.activity.forEach(a => c.push(`${escCsv(a.type)},${escCsv(a.actor)},${escCsv(a.title)},${escCsv(a.datetime)}`));
  } else if (sec === "user_projects") {
    c.push("ID,タイトル,参照数,好き,お気に入り,URL");
    fetchedData.user_projects.forEach(p => c.push(`${escCsv(p.id)},${escCsv(p.title)},${escCsv(p.views)},${escCsv(p.loves)},${escCsv(p.favorites)},${escCsv(p.url)}`));
  } else if (sec === "user_favorites") {
    c.push("ID,タイトル,制作者,URL");
    fetchedData.user_favorites.forEach(p => c.push(`${escCsv(p.id)},${escCsv(p.title)},${escCsv(p.author)},${escCsv(p.url)}`));
  } else if (sec === "user_followers" || sec === "user_following") {
    c.push("ID,ユーザー名,国,URL");
    fetchedData[sec].forEach(u => c.push(`${escCsv(u.id)},${escCsv(u.username)},${escCsv(u.country)},${escCsv(u.url)}`));
  } else if (sec === "user_studios") {
    c.push("ID,スタジオ名,オーナー,URL");
    fetchedData.user_studios.forEach(s => c.push(`${escCsv(s.id)},${escCsv(s.title)},${escCsv(s.owner)},${escCsv(s.url)}`));
  }
  dl(new Blob([c.join("\n")], { type: "text/csv;charset=utf-8;" }), `${getExportPrefix()}_${sec}.csv`);
}

function downloadSectionTxt(sec = "members") {
  if (!hasLoadedData()) return;
  let text = "";
  if (sec === "members") {
    text = `=== マネージャー ===\n${fetchedData.managers.join("\n")}\n\n=== キュレーター ===\n${fetchedData.curators.join("\n")}`;
  } else if (sec === "user_followers" || sec === "user_following") {
    text = fetchedData[sec].map(u => u.username).join("\n");
  }
  dl(new Blob([text], { type: "text/plain;charset=utf-8;" }), `${getExportPrefix()}_${sec}.txt`);
}

/* ============================================================
   Find Express-style search (スタジオ & アカウント両対応)
   ============================================================ */
let findExpressLastQuery = "";
const findExpressOverlay = () => $("findExpressOverlay");

function openFindExpress() {
  if (!hasLoadedData()) {
    alert("先にスタジオまたはアカウントのデータを取得してください。");
    return;
  }
  const overlay = findExpressOverlay();
  overlay.classList.remove("hidden");
  overlay.setAttribute("aria-hidden", "false");
  $("findExpressSearching").classList.add("hidden");
  $("findExpressResult").classList.add("hidden");
  $("findExpressProgress").style.width = "0%";
  $("findExpressInput").value = findExpressLastQuery;
  setTimeout(() => {
    $("findExpressInput").focus();
    $("findExpressInput").select();
  }, 0);
}

function closeFindExpress() {
  const overlay = findExpressOverlay();
  overlay.classList.add("hidden");
  overlay.setAttribute("aria-hidden", "true");
  $("findExpressSearching").classList.add("hidden");
  $("findExpressResult").classList.add("hidden");
  $("findExpressProgress").style.width = "0%";
}

const findExpressSleep = ms => new Promise(r => setTimeout(r, ms));
const findExpressText = value => value == null ? "" : String(value).toLocaleLowerCase("ja-JP");

function findExpressPush(results, category, label, tab, fields, record, index) {
  const haystack = fields.map(findExpressText).join("\n");
  const query = findExpressText(findExpressLastQuery);
  if (query && haystack.includes(query)) results.push({ category, label, tab, record, index });
}

async function runFindExpress() {
  const input = $("findExpressInput");
  const query = input.value.trim();
  if (!query) { input.focus(); return; }

  findExpressLastQuery = query;
  $("findExpressSearchBtn").disabled = true;
  $("findExpressOkBtn").disabled = true;
  $("findExpressResult").classList.add("hidden");
  $("findExpressSearching").classList.remove("hidden");
  $("findExpressProgress").style.width = "0%";

  const results = [];
  const totalSteps = fetchedData.mode === "studio" ? 6 : 7;
  let step = 0;
  const progress = async label => {
    step++;
    $("findExpressProgress").style.width = `${Math.round(step / totalSteps * 100)}%`;
    $("findExpressTitle").innerText = `Find Express - ${label}`;
    await findExpressSleep(40);
  };

  if (fetchedData.mode === "studio") {
    await progress("スタジオ情報");
    findExpressPush(results, "スタジオ", "スタジオ情報", "summary", [fetchedData.meta.id, fetchedData.meta.title, fetchedData.meta.owner, fetchedData.meta.description], fetchedData.meta, 0);

    await progress("プロジェクト");
    fetchedData.projects.forEach((p, i) => findExpressPush(results, "プロジェクト", p.title || `プロジェクト ${p.id}`, "projects", [p.id, p.title, p.actor, p.url], p, i));

    await progress("コメント");
    fetchedData.comments.forEach((c, i) => findExpressPush(results, "コメント", c.content || c.username, "comments", [c.username, c.content, c.datetime], c, i));

    await progress("メンバー");
    fetchedData.managers.forEach((m, i) => findExpressPush(results, "マネージャー", m, "members", [m], m, i));
    fetchedData.curators.forEach((m, i) => findExpressPush(results, "キュレーター", m, "members", [m], m, i));

    await progress("活動ログ");
    fetchedData.activity.forEach((a, i) => findExpressPush(results, "活動ログ", a.title || a.type, "activity", [a.type, a.actor, a.title, a.datetime], a, i));
  } else {
    await progress("アカウント情報");
    findExpressPush(results, "アカウント", fetchedData.meta.username, "summary", [fetchedData.meta.id, fetchedData.meta.username, fetchedData.meta.country, fetchedData.meta.bio, fetchedData.meta.status], fetchedData.meta, 0);

    await progress("共有作品");
    fetchedData.user_projects.forEach((p, i) => findExpressPush(results, "共有作品", p.title || `作品 ${p.id}`, "user-projects", [p.id, p.title, p.url], p, i));

    await progress("お気に入り");
    fetchedData.user_favorites.forEach((p, i) => findExpressPush(results, "お気に入り", p.title || `作品 ${p.id}`, "user-favorites", [p.id, p.title, p.author, p.url], p, i));

    await progress("フォロワー");
    fetchedData.user_followers.forEach((u, i) => findExpressPush(results, "フォロワー", u.username, "user-followers", [u.id, u.username, u.country], u, i));

    await progress("フォロー中");
    fetchedData.user_following.forEach((u, i) => findExpressPush(results, "フォロー中", u.username, "user-following", [u.id, u.username, u.country], u, i));

    await progress("所属スタジオ");
    fetchedData.user_studios.forEach((s, i) => findExpressPush(results, "スタジオ", s.title || `スタジオ ${s.id}`, "user-studios", [s.id, s.title, s.owner], s, i));
  }

  await progress("照合完了");
  $("findExpressSearching").classList.add("hidden");
  $("findExpressResult").classList.remove("hidden");
  $("findExpressSearchBtn").disabled = false;
  $("findExpressOkBtn").disabled = false;
  $("findExpressTitle").innerText = "Find Express";
  $("findExpressResultCount").innerText = `${results.length}件該当`;

  const list = $("findExpressResultList");
  if (!results.length) {
    list.innerHTML = '<div class="find-express-no-result">該当するデータはありません。</div>';
    window._findExpressResults = [];
    return;
  }

  list.innerHTML = results.slice(0, 100).map((r, i) =>
    `<button class="find-express-result-item" onclick="jumpToFindExpressResult(${i})">` +
    `<span class="find-express-result-category">${esc(r.category)}</span>` +
    `<span class="find-express-result-label">${esc(r.label)}</span>` +
    `</button>`
  ).join("") + (results.length > 100 ? `<div class="find-express-result-more">表示は先頭100件までです（全${results.length}件）。</div>` : "");

  window._findExpressResults = results;
}

function jumpToFindExpressResult(index) {
  const results = window._findExpressResults || [];
  const r = results[index];
  if (!r) return;
  closeFindExpress();
  switchTab(r.tab);

  let target = null;
  if (r.tab === "projects") target = $("tableProjectsBody").children[r.index];
  else if (r.tab === "comments") target = $("tableCommentsBody").children[r.index];
  else if (r.tab === "activity") target = $("tableActivityBody").children[r.index];
  else if (r.tab === "members") {
    const listId = r.category === "マネージャー" ? "listManagers" : "listCurators";
    target = $(listId).children[r.index];
  } else if (r.tab === "user-projects") target = $("tableUserProjectsBody").children[r.index];
  else if (r.tab === "user-favorites") target = $("tableUserFavoritesBody").children[r.index];
  else if (r.tab === "user-followers") target = $("tableUserFollowersBody").children[r.index];
  else if (r.tab === "user-following") target = $("tableUserFollowingBody").children[r.index];
  else if (r.tab === "user-studios") target = $("tableUserStudiosBody").children[r.index];
  else target = $("view-summary");

  if (target) {
    target.classList.add("find-express-hit");
    target.scrollIntoView({ behavior: "smooth", block: "center" });
    setTimeout(() => target.classList.remove("find-express-hit"), 1800);
  }
}

document.addEventListener("keydown", e => {
  if (e.ctrlKey && e.key.toLowerCase() === "f") {
    e.preventDefault();
    openFindExpress();
  }
  if (e.key === "Escape" && !findExpressOverlay().classList.contains("hidden")) closeFindExpress();
  if (e.key === "Enter" && document.activeElement === $("findExpressInput") && !$("findExpressSearchBtn").disabled) {
    e.preventDefault();
    runFindExpress();
  }
});

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js")
      .then(reg => console.log("サービスワーカー登録成功:", reg.scope))
      .catch(err => console.error("サービスワーカー登録失敗:", err));
  });
}
