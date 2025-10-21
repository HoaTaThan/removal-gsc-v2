let processingState = {
    isRunning: false,
    isPaused: false,
    currentIndex: 0,
    urls: [],
    tabId: null,
    usePrefix: false,
    delay: 0.7,
    stats: {
        total: 0,
        done: 0,
        errors: 0
    },
    logs: []
};

chrome.runtime.onInstalled.addListener(() => {
    console.log("🚀 Removals GSC Extension Installed");
    chrome.storage.local.set({ processingState });
});

chrome.runtime.onStartup.addListener(() => {
    chrome.storage.local.get("processingState", (data) => {
        if (data.processingState) {
            processingState = data.processingState;
            console.log("🔄 Restored state after restart");
        }
    });
});

// Receive messages from popup
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    console.log("📩 Background received:", message);

    switch (message.action) {
        case 'START_PROCESSING':
            startProcessing(message.data);
            sendResponse({ success: true });
            break;
        case 'PAUSE_PROCESSING':
            pauseProcessing();
            sendResponse({ success: true });
            break;
        case 'RESUME_PROCESSING':
            resumeProcessing();
            sendResponse({ success: true });
            break;
        case 'GET_STATE':
            sendResponse({ state: processingState });
            break;
        case 'CLEAR_LOGS':
            processingState.logs = [];
            chrome.storage.local.set({ processingState });
            sendResponse({ success: true });
            break;
        default:
            sendResponse({ error: 'Unknown action' });
    }

    return true;
});

function addLog(message, type = 'info', url = null) {
    const timestamp = new Date().toLocaleTimeString();
    const entry = { time: timestamp, message, type, url };
    processingState.logs.push(entry);

    if (processingState.logs.length > 200) processingState.logs.shift();

    chrome.storage.local.set({ processingState });
    notifyPopup('LOG_UPDATED', entry);
}

function notifyPopup(type, data = null) {
    try {
        chrome.runtime.sendMessage({ type, data, state: processingState }, () => {
            if (chrome.runtime.lastError) return;
        });
    } catch (e) {
        console.warn('Popup not open, skip notify');
    }
}

async function startProcessing(data) {
    processingState = {
        isRunning: true,
        isPaused: false,
        currentIndex: 0,
        urls: data.urls,
        tabId: data.tabId,
        usePrefix: data.usePrefix,
        delay: data.delay,
        stats: {
            total: data.urls.length,
            done: 0,
            errors: 0
        },
        logs: []
    };

    addLog(`🚀 Starting bulk removal for ${data.urls.length} URLs`, 'info');
    chrome.storage.local.set({ processingState });

    processNextUrl();
}

function pauseProcessing() {
    processingState.isPaused = true;
    addLog('⏸️ Process paused', 'info');
    chrome.storage.local.set({ processingState });
}

function resumeProcessing() {
    processingState.isPaused = false;
    addLog('▶️ Process resumed', 'info');
    chrome.storage.local.set({ processingState });
    processNextUrl();
}

async function processNextUrl() {
    if (!processingState.isRunning || processingState.isPaused) return;

    if (processingState.currentIndex >= processingState.urls.length) {
        processingState.isRunning = false;
        addLog('✅ All URLs processed!', 'success');
        chrome.storage.local.set({ processingState });
        notifyPopup('PROCESSING_COMPLETE', processingState.stats);
        return;
    }

    const url = processingState.urls[processingState.currentIndex];
    addLog(`⚙️ Processing: ${url}`, 'processing', url);

    try {
        await removeUrl(url);
        processingState.stats.done++;
        addLog(`✓ Successfully removed: ${url}`, 'success', url);
    } catch (error) {
        processingState.stats.errors++;
        addLog(`❌ Failed: ${url} - ${error.message}`, 'error', url);
    }

    processingState.currentIndex++;
    chrome.storage.local.set({ processingState });
    notifyPopup('PROGRESS_UPDATED', {
        current: processingState.currentIndex,
        total: processingState.stats.total
    });

    if (processingState.currentIndex < processingState.urls.length) {
        setTimeout(() => processNextUrl(), processingState.delay * 1000);
    }
}

async function removeUrl(url) {
    const tabId = processingState.tabId;

    try {
        await chrome.tabs.get(tabId);
    } catch {
        addLog('🛑 Tab closed - stopping process', 'error');
        processingState.isRunning = false;
        chrome.storage.local.set({ processingState });
        notifyPopup('PROCESSING_STOPPED');
        throw new Error('Tab closed or not found');
    }

    try {
        await click('div[role="button"].ZGldwb', tabId);
        await sleep(500);
        await waitForm('div[aria-label="New Request"]', tabId);
        await fillInput("input.VfPpkd-fmcmS-wGMbrd", url, tabId);
        await sleep(300);

        if (processingState.usePrefix) {
            await clickTypePrefix('div[data-value="yNQTT"]', tabId);
            await sleep(300);
        }

        await click('div[role="button"].tWntE', tabId);
        await sleep(500);
        await waitForm("div.Ka0n7d[aria-labelledby]", tabId);
        await click('div[role="button"][data-id="EBS5u"]', tabId);
        await sleep(800);

        const result = await Promise.race([
            waitForm("div.VcC8Fc", tabId, 8000).then(() => "success"),
            waitForm("div.EwFnZe[aria-labelledby]", tabId, 8000).then(() => "duplicate"),
            sleep(10000).then(() => "timeout")
        ]);

        if (result === "duplicate") throw new Error('Duplicate request');
        if (result === "timeout") throw new Error('Request timeout');
    } catch (error) {
        throw error;
    }
}

async function click(selector, tabId) {
    const result = await chrome.scripting.executeScript({
        target: { tabId },
        func: (selector) => {
            const el = document.querySelector(selector);
            if (el) { el.click(); return true; }
            return false;
        },
        args: [selector]
    });

    if (!result || !result[0] || !result[0].result)
        throw new Error(`Element not found: ${selector}`);
}

async function clickTypePrefix(selector, tabId) {
    await chrome.scripting.executeScript({
        target: { tabId },
        func: (sel) => {
            const el = document.querySelector(sel);
            if (el) el.click();
        },
        args: [selector]
    });
}

async function fillInput(selector, value, tabId) {
    await chrome.scripting.executeScript({
        target: { tabId },
        func: (sel, val) => {
            const input = document.querySelector(sel);
            if (input) {
                input.value = val;
                input.dispatchEvent(new Event("input", { bubbles: true }));
                input.dispatchEvent(new Event("change", { bubbles: true }));
            }
        },
        args: [selector, value]
    });
}

async function waitForm(selector, tabId, timeout = 5000) {
    const result = await chrome.scripting.executeScript({
        target: { tabId },
        func: (sel, timeout) =>
            new Promise((resolve, reject) => {
                const start = Date.now();
                const interval = setInterval(() => {
                    const el = document.querySelector(sel);
                    if (el) { clearInterval(interval); resolve(true); }
                    else if (Date.now() - start > timeout) {
                        clearInterval(interval);
                        reject(new Error(`Timeout: ${sel}`));
                    }
                }, 100);
            }),
        args: [selector, timeout]
    });

    if (result && result[0] && result[0].result) return true;
    throw new Error('Wait failed');
}

// 🔁 Auto-save state every 500ms (đảm bảo luôn khôi phục được)
setInterval(() => {
    chrome.storage.local.set({ processingState });
}, 500);


function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}
