// Popup script - UI + Auto state restore + Save input
const $ = (e) => document.getElementById(e);
const delayInput = $("delay");
const exactUrlType = $("exact-url");
const prefixUrlType = $("prefix-url");
const startBtn = $("removeUrls");
const pauseBtn = $("pauseButton");
const resumeBtn = $("resumeButton");
const logContainer = $("logContainer");
const progressBar = $("progressBar");
const clearLogBtn = $("clearLog");
const exportLogBtn = $("exportLog");
const urlListInput = $("urlList");

let currentState = null;
let updateInterval = null;

// 🧠 1️⃣ Khôi phục lại dữ liệu người dùng đã nhập trước đó
chrome.storage.local.get("savedUrlInput", (data) => {
    if (data.savedUrlInput) {
        urlListInput.value = data.savedUrlInput;
    }
});

// 📝 2️⃣ Lưu dữ liệu nhập mỗi khi thay đổi
urlListInput.addEventListener("input", () => {
    chrome.storage.local.set({ savedUrlInput: urlListInput.value });
});

// 🔁 3️⃣ Lấy state hiện tại từ storage và background
async function loadState() {
    try {
        const data = await chrome.storage.local.get("processingState");
        if (data && data.processingState) {
            currentState = data.processingState;
            updateUI();
        }
    } catch (e) {
        console.warn("⚠️ Failed to load from storage:", e);
    }

    try {
        const response = await chrome.runtime.sendMessage({ action: 'GET_STATE' });
        if (response && response.state) {
            currentState = response.state;
            updateUI();
        }
    } catch {
        // background có thể đang ngủ, bỏ qua
    }
}

// 🔔 4️⃣ Theo dõi realtime thay đổi storage để cập nhật UI
chrome.storage.onChanged.addListener((changes, namespace) => {
    if (namespace === 'local' && changes.processingState) {
        currentState = changes.processingState.newValue;
        updateUI();
    }
});

// 🪄 5️⃣ Lắng nghe log & progress từ background
chrome.runtime.onMessage.addListener((message) => {
    if (message.type === 'LOG_UPDATED') addLogToUI(message.data);
    else if (message.type === 'PROGRESS_UPDATED')
        updateProgress(message.data.current, message.data.total);
    else if (message.type === 'PROCESSING_COMPLETE') handleComplete();

    if (message.state) {
        currentState = message.state;
        updateUI();
    }
});

// 🧩 Cập nhật UI dựa trên state hiện tại
function updateUI() {
    if (!currentState) return;

    $("total-url").innerText = currentState.stats.total;
    $("done-url").innerText = currentState.stats.done;
    $("error-url").innerText = currentState.stats.errors;

    // Buttons
    if (currentState.isRunning && !currentState.isPaused) {
        startBtn.disabled = true;
        pauseBtn.style.display = "inline-block";
        resumeBtn.style.display = "none";
    } else if (currentState.isRunning && currentState.isPaused) {
        startBtn.disabled = true;
        pauseBtn.style.display = "none";
        resumeBtn.style.display = "inline-block";
    } else {
        startBtn.disabled = false;
        pauseBtn.style.display = "none";
        resumeBtn.style.display = "none";
    }

    // Progress
    if (currentState.stats.total > 0)
        updateProgress(currentState.currentIndex, currentState.stats.total);

    // Logs
    logContainer.innerHTML = '';
    currentState.logs.forEach(addLogToUI);
}

// 🧾 Log UI
function addLogToUI(logEntry) {
    const logDiv = document.createElement('div');
    logDiv.className = `log-entry log-${logEntry.type}`;
    logDiv.innerHTML = `<span class="text-muted">[${logEntry.time}]</span> ${logEntry.message}`;
    logContainer.appendChild(logDiv);
    logContainer.scrollTop = logContainer.scrollHeight;
}

// 📊 Progress UI
function updateProgress(current, total) {
    const percent = Math.round((current / total) * 100);
    progressBar.style.width = `${percent}%`;
    progressBar.textContent = `${percent}% (${current}/${total})`;
}

// ✅ Khi hoàn thành xử lý
function handleComplete() {
    startBtn.disabled = false;
    pauseBtn.style.display = "none";
    resumeBtn.style.display = "none";
    if (updateInterval) clearInterval(updateInterval);
}

// 📦 Xuất log ra file
async function exportLogs() {
    if (!currentState || !currentState.logs.length) {
        alert('No logs to export');
        return;
    }
    const text = currentState.logs.map(l => `[${l.time}] ${l.type.toUpperCase()}: ${l.message}`).join('\n');
    const blob = new Blob([text], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `gsc-removal-logs-${Date.now()}.txt`;
    a.click();
    URL.revokeObjectURL(url);
}

// 🧠 Delay tối thiểu 0.1s
delayInput.addEventListener("input", function (e) {
    let value = parseFloat(e.target.value);
    if (isNaN(value) || value < 0.1) {
        e.target.value = 0.1;
    }
});

// 🚀 Bắt đầu xử lý
startBtn.addEventListener("click", async () => {
    const urls = urlListInput.value.trim().split("\n").filter(u => u.trim());
    if (!urls.length) return alert("⚠️ Please enter URLs!");

    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tabs.length) return alert("❌ No active tab found");
    const tab = tabs[0];

    if (!tab.url.includes("search-console/removals")) {
        alert("⚠️ Please open Google Search Console - Removals page");
        return;
    }

    await chrome.runtime.sendMessage({ action: 'CLEAR_LOGS' });
    $("done-url").innerText = 0;
    $("error-url").innerText = 0;
    $("total-url").innerText = urls.length;
    logContainer.innerHTML = '';
    updateProgress(0, urls.length);

    const delay = parseFloat(delayInput.value);
    await chrome.runtime.sendMessage({
        action: 'START_PROCESSING',
        data: { urls, tabId: tab.id, usePrefix: prefixUrlType.checked, delay }
    });

    // ❗️Tùy chọn: clear input sau khi start
    // chrome.storage.local.remove("savedUrlInput");
    // urlListInput.value = "";

    if (updateInterval) clearInterval(updateInterval);
    updateInterval = setInterval(loadState, 700);
});

// ⏸️ Tạm dừng
pauseBtn.addEventListener("click", async () => {
    await chrome.runtime.sendMessage({ action: 'PAUSE_PROCESSING' });
    loadState();
});

// ▶️ Tiếp tục
resumeBtn.addEventListener("click", async () => {
    await chrome.runtime.sendMessage({ action: 'RESUME_PROCESSING' });
    loadState();
});

// 🧹 Xóa log
clearLogBtn.addEventListener("click", async () => {
    await chrome.runtime.sendMessage({ action: 'CLEAR_LOGS' });
    logContainer.innerHTML = '';
});

// 💾 Xuất log
exportLogBtn.addEventListener("click", exportLogs);

// 🔄 Khi popup mở → load dữ liệu hiện tại
loadState();

// 🧯 Clear interval khi popup đóng
window.addEventListener('unload', () => {
    if (updateInterval) clearInterval(updateInterval);
});