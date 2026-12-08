// ============================================================
// Money Tracker — Google Apps Script
// Discord Slash Command Handler + Google Sheets + Auto Alerts
// ============================================================

/**
 * 在 GAS 專案設定 > 指令碼屬性 中設定以下變數：
 *   SHEET_ID            — Google Sheets 的試算表 ID（必填）
 *   DISCORD_WEBHOOK_URL — Discord 頻道的 Webhook URL（選填，用於每日提醒/週報/月報推播）
 *
 * 定時提醒安裝方式：
 *   在 GAS 編輯器上方選擇 `setupTriggers` 並執行一次，即可自動建立：
 *   - 每日 21:00~22:00：未記帳提醒，有記帳則不打擾（sendDailyReminder）
 *   - 每週日 20:00~21:00：每週消費週報（sendWeeklyReport）
 *   - 每月 1 日 09:00~10:00：上月結算 & 本月預算提醒（sendMonthlyReport）
 */

const CATEGORY_KEYWORDS = [
  {
    category: '餐飲',
    keywords: [
      '早餐', '午餐', '晚餐', '宵夜', '便當', '麵', '飯', '咖啡', '飲料', '奶茶',
      '手搖', '星巴克', '麥當勞', '肯德基', '摩斯', '餐廳', '火鍋', '燒肉', '壽司',
      '麵包', '甜點', '蛋糕', '點心', '零食', '水果', '外送', 'ubereats', 'foodpanda',
      '吃', '喝', '聚餐', '酒吧', '居酒屋', '夜市', '7-11', '全家', '萊爾富', '超商',
    ],
  },
  {
    category: '交通',
    keywords: [
      '捷運', '公車', '高鐵', '台鐵', '火車', '計程車', 'uber', '55688', '加油',
      '油錢', '停車', '保養', '機車', '汽車', '悠遊卡', '機票', '車資', '通勤',
      '過路費', 'etc', 'youbike', '共享',
    ],
  },
  {
    category: '日用',
    keywords: [
      '日用品', '全聯', '家樂福', '好市多', 'costco', '寶雅', '屈臣氏', '康是美',
      '衛生紙', '洗衣', '水電', '網路', '電話費', '剪髮', '理髮', '牙膏', '洗髮', '沐浴',
    ],
  },
  {
    category: '購物',
    keywords: [
      '衣服', '褲子', '鞋', '包', '蝦皮', 'momo', 'pchome', 'uniqlo', 'zara',
      'ikea', '網購', '3c', '手機', '耳機', '電腦', '書', '禮物',
    ],
  },
  {
    category: '娛樂',
    keywords: [
      '電影', '遊戲', 'steam', 'switch', 'ps5', '唱歌', 'ktv', '展覽', '演唱會',
      '旅遊', '住宿', '飯店', '訂閱', 'netflix', 'spotify', 'youtube', '健身', '運動',
    ],
  },
  {
    category: '醫療',
    keywords: [
      '醫院', '診所', '看醫生', '掛號', '藥局', '買藥', '牙醫', '保健', '維他命',
    ],
  },
];

// ── Entry Point ──────────────────────────────────────────────

function doPost(e) {
  try {
    const body = JSON.parse(e.postData.contents);

    // Discord PING (type 1) — 端點驗證
    if (body.type === 1) {
      return jsonResponse({ type: 1 });
    }

    // Discord APPLICATION_COMMAND (type 2) — Slash Command
    if (body.type === 2) {
      return handleCommand(body);
    }

    return jsonResponse({ type: 4, data: { content: '❓ Unknown request type' } });
  } catch (err) {
    return jsonResponse({ type: 4, data: { content: `❌ System error: ${err.message}` } });
  }
}

// ── Command Router ───────────────────────────────────────────

function handleCommand(interaction) {
  const commandName = interaction.data.name;

  // 將 options 陣列轉成 {name: value} 的物件方便使用
  const options = {};
  if (interaction.data.options) {
    interaction.data.options.forEach(opt => {
      options[opt.name] = opt.value;
    });
  }

  let message = '';

  switch (commandName) {
    case '支出':
      message = addExpense(options['item'], options['amount'], options['category'], options['date']);
      break;
    case '無消費':
      message = addNoSpendDay(options['date']);
      break;
    case '撤銷':
      message = undoLastExpense();
      break;
    case '小結':
      message = getDailySummary();
      break;
    case '收入':
      message = addIncome(options['item'], options['amount']);
      break;
    case '固定':
      message = addFixedExpense(options['item'], options['amount']);
      break;
    case '統計':
      message = getSummary(options['month'] || null);
      break;
    case '預算':
      message = setBudgetLimit(options['amount']);
      break;
    default:
      message = `❓ Unknown command: ${commandName}`;
  }

  return jsonResponse({
    type: 4,
    data: { content: message }
  });
}

// ── Helpers ──────────────────────────────────────────────────

function jsonResponse(data) {
  return ContentService
    .createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}

function getSpreadsheet() {
  const sheetId = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  if (!sheetId) throw new Error('SHEET_ID is not set in script properties');
  return SpreadsheetApp.openById(sheetId);
}

function nowTaipei() {
  return new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Taipei' }));
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function formatYMD(year, month, day) {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

function formatDateObjYMD(dateObj) {
  return formatYMD(dateObj.getFullYear(), dateObj.getMonth() + 1, dateObj.getDate());
}

function inferCategory(item, explicitCategory) {
  if (explicitCategory) return explicitCategory;
  const lower = String(item || '').toLowerCase();
  for (let i = 0; i < CATEGORY_KEYWORDS.length; i++) {
    const group = CATEGORY_KEYWORDS[i];
    for (let j = 0; j < group.keywords.length; j++) {
      if (lower.includes(group.keywords[j])) {
        return group.category;
      }
    }
  }
  return '其他';
}

/**
 * 解析使用者輸入的日期字串（空值、今天、昨天、前天、MM-DD、YYYY-MM-DD）
 */
function parseDateOption(dateStr) {
  const now = nowTaipei();

  if (!dateStr || !String(dateStr).trim()) {
    const formatted = Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd HH:mm:ss');
    return {
      dateStr: formatted,
      ymd: formatDateObjYMD(now),
      year: now.getFullYear(),
      month: now.getMonth() + 1,
      day: now.getDate(),
      isBackdated: false,
    };
  }

  const raw = String(dateStr).trim().toLowerCase();
  let target = null;

  if (raw === '今天' || raw === 'today') {
    const formatted = Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd HH:mm:ss');
    return {
      dateStr: formatted,
      ymd: formatDateObjYMD(now),
      year: now.getFullYear(),
      month: now.getMonth() + 1,
      day: now.getDate(),
      isBackdated: false,
    };
  }

  if (raw === '昨天' || raw === 'yesterday') {
    target = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  } else if (raw === '前天') {
    target = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 2);
  } else {
    const fullMatch = raw.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
    const shortMatch = raw.match(/^(\d{1,2})[-/](\d{1,2})$/);

    if (fullMatch) {
      const y = parseInt(fullMatch[1], 10);
      const m = parseInt(fullMatch[2], 10);
      const d = parseInt(fullMatch[3], 10);
      const candidate = new Date(y, m - 1, d);
      if (candidate.getFullYear() === y && candidate.getMonth() === m - 1 && candidate.getDate() === d) {
        target = candidate;
      }
    } else if (shortMatch) {
      let y = now.getFullYear();
      const m = parseInt(shortMatch[1], 10);
      const d = parseInt(shortMatch[2], 10);
      let candidate = new Date(y, m - 1, d);
      if (candidate.getFullYear() === y && candidate.getMonth() === m - 1 && candidate.getDate() === d) {
        // 若指定日期比今天晚超過 30 天（例如 1 月補記 12 月），視為上一年
        const diffDays = (candidate - now) / (1000 * 60 * 60 * 24);
        if (diffDays > 30) {
          y -= 1;
          candidate = new Date(y, m - 1, d);
        }
        target = candidate;
      }
    }
  }

  if (!target) {
    return { error: '❌ 日期格式不正確，請使用：`昨天`、`前天`、`04-01` 或 `2026-04-01`' };
  }

  const y = target.getFullYear();
  const m = target.getMonth() + 1;
  const d = target.getDate();
  const ymd = formatYMD(y, m, d);
  const isToday = ymd === formatDateObjYMD(now);
  const timePart = isToday
    ? Utilities.formatDate(new Date(), 'Asia/Taipei', 'HH:mm:ss')
    : '23:59:00';

  return {
    dateStr: `${ymd} ${timePart}`,
    ymd,
    year: y,
    month: m,
    day: d,
    isBackdated: !isToday,
  };
}

/**
 * 讀取指定月份預算；若當月未設定，自動往回最多 12 個月沿用最近一次預算
 */
function getBudgetForMonth(settingsData, targetYear, targetMonth) {
  const budgetMap = {};
  settingsData.forEach(row => {
    if (row.length < 2 || !row[0]) return;
    const key = String(row[0]);
    if (key.startsWith('Budget:')) {
      const val = parseInt(row[1], 10) || 0;
      if (val > 0) {
        budgetMap[key.replace('Budget:', '')] = val;
      }
    }
  });

  const exactKey = `${targetYear}/${targetMonth}`;
  if (budgetMap[exactKey]) {
    return { amount: budgetMap[exactKey], inherited: false, fromMonth: null };
  }

  let y = targetYear;
  let m = targetMonth;
  for (let i = 0; i < 12; i++) {
    m -= 1;
    if (m === 0) {
      m = 12;
      y -= 1;
    }
    const key = `${y}/${m}`;
    if (budgetMap[key]) {
      return { amount: budgetMap[key], inherited: true, fromMonth: key };
    }
  }

  return { amount: 0, inherited: false, fromMonth: null };
}

/**
 * 解析 Expenses 工作表資料（統一格式，避開 Date 物件時區位移）
 */
function parseExpenseRows(allExpenses) {
  const rows = [];
  allExpenses.slice(1).forEach(row => {
    if (!row[0]) return;
    const rawDate = String(row[0]).replace(/\//g, '-').trim();
    const ymd = rawDate.slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return;
    rows.push({
      dateStr: rawDate,
      ymd,
      monthStr: ymd.slice(0, 7),
      item: String(row[1] || ''),
      amount: parseInt(row[2], 10) || 0,
      category: String(row[3] || '支出'),
      note: String(row[4] || ''),
    });
  });
  return rows;
}

/**
 * 計算連續記帳天數（包含日常支出與無消費打卡，排除獎金）
 */
function calculateStreak(parsedRows, now) {
  const recordedDays = new Set();
  parsedRows.forEach(r => {
    if (r.category !== '獎金') {
      recordedDays.add(r.ymd);
    }
  });

  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const todayStr = formatDateObjYMD(today);

  // 如果今天還沒記，從昨天開始往前算（讓提醒能顯示「目前連續 X 天，今天記得維持」）
  let cursor = new Date(today.getTime());
  const hasToday = recordedDays.has(todayStr);
  if (!hasToday) {
    cursor.setDate(cursor.getDate() - 1);
  }

  let streak = 0;
  while (recordedDays.has(formatDateObjYMD(cursor))) {
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }

  return { streak, hasToday };
}

/**
 * 產生即時預算進度、日均可用額度與超支/節奏預警文字
 */
function buildBudgetFeedback(targetYear, targetMonth, addedAmount, parsedRows, settingsData, now) {
  const targetMonthStr = `${targetYear}-${pad2(targetMonth)}`;
  const budgetInfo = getBudgetForMonth(settingsData, targetYear, targetMonth);

  if (budgetInfo.amount <= 0) {
    return '💡 尚未設定本月預算，可用 `/預算` 設定以開啟額度與預警追蹤';
  }

  let monthlyExpense = 0;
  parsedRows.forEach(r => {
    if (r.monthStr === targetMonthStr && r.category !== '獎金' && r.category !== '無消費') {
      monthlyExpense += r.amount;
    }
  });

  const budget = budgetInfo.amount;
  const remaining = budget - monthlyExpense;
  const usagePct = Math.round((monthlyExpense / budget) * 100);
  const prevPct = addedAmount > 0 ? Math.round(((monthlyExpense - addedAmount) / budget) * 100) : usagePct;
  const isCurrentMonth = targetYear === now.getFullYear() && targetMonth === now.getMonth() + 1;
  const inheritTag = budgetInfo.inherited ? `（沿用 ${budgetInfo.fromMonth}）` : '';

  const lines = [];
  lines.push(`📊 ${targetMonth}月預算${inheritTag}：$${monthlyExpense} / $${budget} (${usagePct}%)｜剩餘 **$${remaining}**`);

  if (isCurrentMonth) {
    const daysInMonth = new Date(targetYear, targetMonth, 0).getDate();
    const dayOfMonth = now.getDate();
    const daysLeft = daysInMonth - dayOfMonth + 1; // 含今日

    if (remaining >= 0) {
      const dailyAllowance = Math.floor(remaining / daysLeft);
      lines.push(`📅 剩餘 ${daysLeft} 天（含今日），日均可用 **$${dailyAllowance}**`);
    } else {
      lines.push(`📅 本月尚餘 ${daysLeft} 天（含今日），目前已透支`);
    }

    // 門檻預警
    if (remaining < 0) {
      lines.push(`🚨 **已超出本月預算 $${Math.abs(remaining)}！**`);
    } else if (usagePct >= 80) {
      lines.push(`⚠️ **預算已使用 ${usagePct}%，進入警戒區！**`);
    } else if (addedAmount > 0 && prevPct < 50 && usagePct >= 50) {
      lines.push(`💡 預算已使用超過一半 (${usagePct}%)`);
    }

    // 時間進度 vs 花費節奏預警（Burn Rate）
    if (remaining >= 0 && dayOfMonth >= 3) {
      const timePct = Math.round((dayOfMonth / daysInMonth) * 100);
      if (usagePct - timePct >= 15) {
        const projected = Math.round((monthlyExpense / dayOfMonth) * daysInMonth);
        const overText = projected > budget ? `，預計超支 $${projected - budget}` : '';
        lines.push(`📈 消費偏快：本月經過 ${timePct}%，預算已用 ${usagePct}%（照此速度月底預估 $${projected}${overText}）`);
      }
    }
  } else if (remaining < 0) {
    lines.push(`🚨 ${targetMonth}月已超出預算 $${Math.abs(remaining)}`);
  }

  return lines.join('\n');
}

function postToDiscordWebhook(content) {
  const webhookUrl = PropertiesService.getScriptProperties().getProperty('DISCORD_WEBHOOK_URL');
  if (!webhookUrl) {
    throw new Error('DISCORD_WEBHOOK_URL is not set in script properties');
  }
  const response = UrlFetchApp.fetch(webhookUrl, {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify({ content }),
    muteHttpExceptions: true,
  });
  const code = response.getResponseCode();
  if (code < 200 || code >= 300) {
    throw new Error(`Discord Webhook failed (HTTP ${code}): ${response.getContentText()}`);
  }
}

// ── Command Handlers ─────────────────────────────────────────

/**
 * /支出 item:名稱 amount:金額 [category:分類] [date:補記日期]
 */
function addExpense(item, amount, explicitCategory, dateOption) {
  try {
    const parsedDate = parseDateOption(dateOption);
    if (parsedDate.error) return parsedDate.error;

    const category = inferCategory(item, explicitCategory);
    const ss = getSpreadsheet();
    const expensesSheet = ss.getSheetByName('Expenses');
    const settingsSheet = ss.getSheetByName('Settings');

    expensesSheet.appendRow(["'" + parsedDate.dateStr, item, amount, category, '']);

    const parsedRows = parseExpenseRows(expensesSheet.getDataRange().getDisplayValues());
    const settingsData = settingsSheet.getDataRange().getValues();
    const now = nowTaipei();

    const dateTag = parsedDate.isBackdated ? `（補記 ${parsedDate.ymd}）` : '';
    const budgetText = buildBudgetFeedback(
      parsedDate.year,
      parsedDate.month,
      amount,
      parsedRows,
      settingsData,
      now
    );
    const { streak } = calculateStreak(parsedRows, now);
    const streakLine = streak > 0 ? `\n🔥 連續記帳 **${streak} 天**` : '';

    return `✅ 已記錄：**${item}** $${amount} \`[${category}]\`${dateTag}\n${budgetText}${streakLine}`;
  } catch (e) {
    return `❌ Write failed: ${e.message}`;
  }
}

/**
 * /無消費 [date:日期]
 */
function addNoSpendDay(dateOption) {
  try {
    const parsedDate = parseDateOption(dateOption);
    if (parsedDate.error) return parsedDate.error;

    const ss = getSpreadsheet();
    const expensesSheet = ss.getSheetByName('Expenses');
    const settingsSheet = ss.getSheetByName('Settings');
    const existingRows = parseExpenseRows(expensesSheet.getDataRange().getDisplayValues());

    const alreadyNoSpend = existingRows.some(
      r => r.ymd === parsedDate.ymd && r.category === '無消費'
    );
    if (!alreadyNoSpend) {
      expensesSheet.appendRow(["'" + parsedDate.dateStr, '無消費日', 0, '無消費', '']);
    }

    const parsedRows = alreadyNoSpend
      ? existingRows
      : parseExpenseRows(expensesSheet.getDataRange().getDisplayValues());
    const settingsData = settingsSheet.getDataRange().getValues();
    const now = nowTaipei();

    const { streak } = calculateStreak(parsedRows, now);
    const budgetText = buildBudgetFeedback(
      parsedDate.year,
      parsedDate.month,
      0,
      parsedRows,
      settingsData,
      now
    );
    const dateTag = parsedDate.isBackdated ? `（${parsedDate.ymd}）` : '（今日）';
    const header = alreadyNoSpend
      ? `🎉 ${dateTag}已打卡過無消費日！`
      : `🎉 無消費日打卡成功${dateTag}！省錢超棒！`;

    return `${header}\n🔥 連續記帳 **${streak} 天**\n${budgetText}`;
  } catch (e) {
    return `❌ Failed: ${e.message}`;
  }
}

/**
 * /撤銷 — 刪除 Expenses 最後一筆紀錄
 */
function undoLastExpense() {
  try {
    const ss = getSpreadsheet();
    const expensesSheet = ss.getSheetByName('Expenses');
    const lastRow = expensesSheet.getLastRow();

    if (lastRow <= 1) {
      return '⚠️ 目前沒有可以撤銷的紀錄';
    }

    const rowValues = expensesSheet.getRange(lastRow, 1, 1, 5).getDisplayValues()[0];
    const rawDate = String(rowValues[0] || '').replace(/\//g, '-').trim();
    const ymd = rawDate.slice(0, 10);
    const item = rowValues[1] || '';
    const amount = parseInt(rowValues[2], 10) || 0;
    const category = rowValues[3] || '支出';

    expensesSheet.deleteRow(lastRow);

    const now = nowTaipei();
    let targetYear = now.getFullYear();
    let targetMonth = now.getMonth() + 1;
    const m = ymd.match(/^(\d{4})-(\d{2})-/);
    if (m) {
      targetYear = parseInt(m[1], 10);
      targetMonth = parseInt(m[2], 10);
    }

    const parsedRows = parseExpenseRows(expensesSheet.getDataRange().getDisplayValues());
    const settingsData = ss.getSheetByName('Settings').getDataRange().getValues();
    const budgetText = buildBudgetFeedback(targetYear, targetMonth, 0, parsedRows, settingsData, now);

    return `↩️ 已撤銷上一筆紀錄：**${item}** $${amount} \`[${category}]\` (${ymd})\n${budgetText}`;
  } catch (e) {
    return `❌ Undo failed: ${e.message}`;
  }
}

/**
 * /收入 item:名稱 amount:金額
 */
function addIncome(item, amount) {
  try {
    const sheet = getSpreadsheet().getSheetByName('Settings');
    const now = nowTaipei();
    const monthKey = `${now.getFullYear()}/${now.getMonth() + 1}`;
    const key = `Income:${monthKey}:${item}`;
    sheet.appendRow([key, amount]);
    return `✅ Income recorded: **${item}** $${amount} (${monthKey})`;
  } catch (e) {
    return `❌ Write failed: ${e.message}`;
  }
}

/**
 * /固定 item:名稱 amount:金額
 */
function addFixedExpense(item, amount) {
  try {
    const sheet = getSpreadsheet().getSheetByName('Settings');
    const key = `Fixed:${item}`;
    const data = sheet.getDataRange().getValues();

    for (let i = 0; i < data.length; i++) {
      if (String(data[i][0]) === key) {
        sheet.getRange(i + 1, 2).setValue(amount);
        return `✅ Fixed expense updated: **${item}** $${amount}`;
      }
    }

    sheet.appendRow([key, amount]);
    return `✅ Fixed expense added: **${item}** $${amount}`;
  } catch (e) {
    return `❌ Failed: ${e.message}`;
  }
}

/**
 * /預算 amount:金額
 */
function setBudgetLimit(amount) {
  try {
    const sheet = getSpreadsheet().getSheetByName('Settings');
    const now = nowTaipei();
    const monthKey = `${now.getFullYear()}/${now.getMonth() + 1}`;
    const key = `Budget:${monthKey}`;
    const data = sheet.getDataRange().getValues();

    for (let i = 0; i < data.length; i++) {
      if (String(data[i][0]) === key) {
        sheet.getRange(i + 1, 2).setValue(amount);
        return `✅ Budget updated for month ${now.getMonth() + 1}: **$${amount}**`;
      }
    }

    sheet.appendRow([key, amount]);
    return `✅ Budget set for month ${now.getMonth() + 1}: **$${amount}**`;
  } catch (e) {
    return `❌ Failed: ${e.message}`;
  }
}

/**
 * /統計 [month:月份數字，不填預設本月]
 */
function getSummary(monthParam, explicitYear) {
  try {
    const now = nowTaipei();
    let targetYear = explicitYear || now.getFullYear();
    let targetMonth = now.getMonth() + 1;

    if (monthParam !== null && monthParam !== undefined) {
      targetMonth = parseInt(monthParam, 10);
      // 只有在未指定年份且年初（1~3月）指定較大月份（如 11、12 月），才視為上一年
      if (!explicitYear && targetMonth > now.getMonth() + 1 && (now.getMonth() + 1) <= 3) {
        targetYear--;
      }
    }

    const targetMonthStr = `${targetYear}-${pad2(targetMonth)}`;
    const targetMonthKey = `${targetYear}/${targetMonth}`;

    // ── 讀 Settings ───────────────────────────────────────
    const ss = getSpreadsheet();
    const settingsData = ss.getSheetByName('Settings').getDataRange().getValues();

    let fixedTotal = 0;
    const fixedItems = [];
    let salary = 0;
    let bonusTotal = 0;

    settingsData.forEach(row => {
      if (row.length < 2 || !row[0]) return;
      const key = String(row[0]);
      const val = parseInt(row[1], 10) || 0;

      if (key.startsWith('Fixed:')) {
        fixedTotal += val;
        fixedItems.push(`${key.replace('Fixed:', '')}(${val})`);
      } else if (key.startsWith(`Income:${targetMonthKey}:`)) {
        const itemName = key.split(':').pop();
        if (itemName.includes('獎金')) {
          bonusTotal += val;
        } else {
          salary += val;
        }
      }
    });

    const budgetInfo = getBudgetForMonth(settingsData, targetYear, targetMonth);
    const budgetLimit = budgetInfo.amount;

    // ── 讀 Expenses ───────────────────────────────────────
    const parsedRows = parseExpenseRows(ss.getSheetByName('Expenses').getDataRange().getDisplayValues());

    let monthlyExpense = 0;
    let noSpendDays = 0;
    const dailyItems = [];
    const categoryTotals = {};

    parsedRows.forEach(r => {
      if (r.monthStr !== targetMonthStr) return;
      if (r.category === '獎金') return;
      if (r.category === '無消費') {
        noSpendDays += 1;
        return;
      }
      monthlyExpense += r.amount;
      dailyItems.push({ item: r.item, amount: r.amount, category: r.category });
      categoryTotals[r.category] = (categoryTotals[r.category] || 0) + r.amount;
    });

    // ── 組合訊息 ──────────────────────────────────────────
    const remaining = salary - fixedTotal - monthlyExpense;
    const fixedDetail = fixedItems.length > 0 ? `(${fixedItems.join(', ')})` : '';
    const bonusLine = bonusTotal > 0 ? `\n Bonus: $${bonusTotal}` : '';
    const isCurrentMonth = targetYear === now.getFullYear() && targetMonth === now.getMonth() + 1;

    let inner = `💰 Month ${targetMonth}\n`;
    if (budgetLimit > 0) {
      const spendable = budgetLimit - monthlyExpense;
      const inheritTag = budgetInfo.inherited ? ` (沿用 ${budgetInfo.fromMonth})` : '';
      inner += `Budget: $${budgetLimit}${inheritTag}\n`;
      inner += `Left to spend: $${spendable}\n`;
      if (isCurrentMonth) {
        const daysInMonth = new Date(targetYear, targetMonth, 0).getDate();
        const daysLeft = daysInMonth - now.getDate() + 1;
        if (spendable >= 0) {
          inner += `Daily left: $${Math.floor(spendable / daysLeft)}/day (剩 ${daysLeft} 天)\n`;
        }
      }
    }
    if (noSpendDays > 0) {
      inner += `No-spend days: ${noSpendDays}\n`;
    }
    inner += `-------------------\n`;
    inner += `Income:\n Salary: $${salary}${bonusLine}\n`;
    inner += `Expenses:\n Fixed: $${fixedTotal} ${fixedDetail}\n`;
    inner += ` Daily: $${monthlyExpense}\n`;

    // 分類彙總（有多於一個分類或已使用具體分類時顯示）
    const catEntries = Object.entries(categoryTotals).sort((a, b) => b[1] - a[1]);
    const hasNamedCategories = catEntries.some(([cat]) => cat !== '支出');
    if (hasNamedCategories && catEntries.length > 0) {
      const catStr = catEntries.map(([cat, sum]) => `${cat}($${sum})`).join(', ');
      inner += ` Categories: ${catStr}\n`;
    }

    if (dailyItems.length > 0) {
      dailyItems.forEach(({ item, amount }) => {
        inner += ` - ${item}: $${amount}\n`;
      });
    }
    inner += `-------------------\n`;
    inner += `Saved: $${remaining}`;

    return `\`\`\`\n${inner}\n\`\`\``;

  } catch (e) {
    return `❌ Query failed: ${e.message}`;
  }
}

/**
 * /小結 — 主動查詢今日消費小結、本月預算進度與連續記帳天數
 */
function getDailySummary() {
  try {
    const now = nowTaipei();
    const todayStr = formatDateObjYMD(now);
    const ss = getSpreadsheet();
    const parsedRows = parseExpenseRows(ss.getSheetByName('Expenses').getDataRange().getDisplayValues());
    const settingsData = ss.getSheetByName('Settings').getDataRange().getValues();

    const todayRows = parsedRows.filter(r => r.ymd === todayStr && r.category !== '獎金');
    const { streak } = calculateStreak(parsedRows, now);
    const budgetText = buildBudgetFeedback(
      now.getFullYear(),
      now.getMonth() + 1,
      0,
      parsedRows,
      settingsData,
      now
    );

    if (todayRows.length === 0) {
      const streakLine = streak > 0
        ? `\n🔥 目前累積連續記帳 **${streak} 天**，今天記得維持！`
        : '';
      return `🌙 **今日小結（${todayStr}）**\n今天目前還沒有記帳紀錄（可用 \`/支出\` 記錄或 \`/無消費\` 打卡）${streakLine}\n${budgetText}`;
    }

    const todayExpenseRows = todayRows.filter(r => r.category !== '無消費');
    if (todayExpenseRows.length === 0) {
      return `🌙 **今日小結（${todayStr}）**\n今天是無消費日 🎉｜🔥 連續記帳 **${streak} 天**\n${budgetText}`;
    }

    const todayTotal = todayExpenseRows.reduce((sum, r) => sum + r.amount, 0);
    const itemLines = todayExpenseRows
      .map(r => `• ${r.item}：$${r.amount} \`[${r.category}]\``)
      .join('\n');

    return `🌙 **今日小結（${todayStr}）**\n今日共記 ${todayExpenseRows.length} 筆，支出 **$${todayTotal}**｜🔥 連續記帳 **${streak} 天**\n${itemLines}\n${budgetText}`;
  } catch (e) {
    return `❌ Query failed: ${e.message}`;
  }
}

// ── Proactive Scheduled Notifications (GAS Triggers) ─────────

/**
 * 每日 21:00 執行：今天未記帳才提醒，已有記帳（含無消費打卡）則不通知
 */
function sendDailyReminder() {
  const now = nowTaipei();
  const todayStr = formatDateObjYMD(now);
  const ss = getSpreadsheet();
  const parsedRows = parseExpenseRows(ss.getSheetByName('Expenses').getDataRange().getDisplayValues());

  const todayRows = parsedRows.filter(r => r.ymd === todayStr && r.category !== '獎金');
  if (todayRows.length > 0) {
    Logger.log(`✅ 今日（${todayStr}）已有 ${todayRows.length} 筆紀錄，略過提醒`);
    return;
  }

  const { streak } = calculateStreak(parsedRows, now);
  const streakHint = streak > 0
    ? `，維持你的 🔥 **${streak} 天連續記帳紀錄**`
    : '';
  const msg = [
    '⏰ **每日記帳提醒**',
    `今天（${todayStr}）還沒有記帳紀錄喔！`,
    `有花錢的話請用 \`/支出\` 記錄；今天都沒花錢也可以用 \`/無消費\` 打卡${streakHint}。`,
  ].join('\n');
  postToDiscordWebhook(msg);
}

/**
 * 每週日 20:00 執行：近 7 天消費週報
 */
function sendWeeklyReport() {
  const now = nowTaipei();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  const thisWeekStart = new Date(today.getTime());
  thisWeekStart.setDate(today.getDate() - 6);
  const lastWeekStart = new Date(today.getTime());
  lastWeekStart.setDate(today.getDate() - 13);
  const lastWeekEnd = new Date(today.getTime());
  lastWeekEnd.setDate(today.getDate() - 7);

  const thisStartStr = formatDateObjYMD(thisWeekStart);
  const thisEndStr = formatDateObjYMD(today);
  const lastStartStr = formatDateObjYMD(lastWeekStart);
  const lastEndStr = formatDateObjYMD(lastWeekEnd);

  const ss = getSpreadsheet();
  const parsedRows = parseExpenseRows(ss.getSheetByName('Expenses').getDataRange().getDisplayValues());
  const settingsData = ss.getSheetByName('Settings').getDataRange().getValues();

  const thisWeekExpenses = [];
  let thisWeekTotal = 0;
  let lastWeekTotal = 0;
  let noSpendCount = 0;
  const catTotals = {};

  parsedRows.forEach(r => {
    if (r.category === '獎金') return;
    if (r.ymd >= thisStartStr && r.ymd <= thisEndStr) {
      if (r.category === '無消費') {
        noSpendCount += 1;
      } else {
        thisWeekTotal += r.amount;
        thisWeekExpenses.push(r);
        catTotals[r.category] = (catTotals[r.category] || 0) + r.amount;
      }
    } else if (r.ymd >= lastStartStr && r.ymd <= lastEndStr && r.category !== '無消費') {
      lastWeekTotal += r.amount;
    }
  });

  const diff = thisWeekTotal - lastWeekTotal;
  const diffText = lastWeekTotal > 0
    ? `（較上週 ${diff >= 0 ? `+$${diff} 🔺` : `-$${Math.abs(diff)} 🔻`}）`
    : '';

  const catLines = Object.entries(catTotals)
    .sort((a, b) => b[1] - a[1])
    .map(([cat, sum]) => `• ${cat}：$${sum}`);

  const top3 = thisWeekExpenses
    .slice()
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 3)
    .map((r, i) => `${i + 1}. ${r.item}：$${r.amount} (${r.ymd.slice(5)})`);

  const budgetText = buildBudgetFeedback(
    now.getFullYear(),
    now.getMonth() + 1,
    0,
    parsedRows,
    settingsData,
    now
  );

  const parts = [
    `🗓️ **每週消費週報（${thisStartStr.slice(5)} ~ ${thisEndStr.slice(5)}）**`,
    `本週總支出：**$${thisWeekTotal}**${diffText}${noSpendCount > 0 ? `｜無消費日 ${noSpendCount} 天` : ''}`,
  ];
  if (catLines.length > 0) {
    parts.push(`**分類統計**\n${catLines.join('\n')}`);
  }
  if (top3.length > 0) {
    parts.push(`**本週 Top ${top3.length} 支出**\n${top3.join('\n')}`);
  }
  parts.push(budgetText);

  postToDiscordWebhook(parts.join('\n\n'));
}

/**
 * 每月 1 日 09:00 執行：上月結算 + 本月預算與收入提醒
 */
function sendMonthlyReport() {
  const now = nowTaipei();
  let lastYear = now.getFullYear();
  let lastMonth = now.getMonth(); // 0-based -> 上個月 (1..12)
  if (lastMonth === 0) {
    lastMonth = 12;
    lastYear -= 1;
  }

  const ss = getSpreadsheet();
  const settingsData = ss.getSheetByName('Settings').getDataRange().getValues();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth() + 1;
  const currentBudget = getBudgetForMonth(settingsData, currentYear, currentMonth);

  const summaryBlock = getSummary(lastMonth, lastYear);

  let nextMonthHint = `💡 新的一個月開始了！別忘了用 \`/收入\` 記錄 ${currentMonth} 月薪水`;
  if (currentBudget.amount > 0 && currentBudget.inherited) {
    nextMonthHint += `\n📌 ${currentMonth} 月預算已自動沿用上月設定（**$${currentBudget.amount}**），如需調整請使用 \`/預算\``;
  } else if (currentBudget.amount === 0) {
    nextMonthHint += `，並用 \`/預算\` 設定本月預算`;
  }

  const msg = `📅 **${lastYear} 年 ${lastMonth} 月結算報告**\n${summaryBlock}\n${nextMonthHint}`;
  postToDiscordWebhook(msg);
}

/**
 * 一鍵安裝所有定時觸發器（在 GAS 編輯器執行一次即可）
 */
function setupTriggers() {
  const managed = ['sendDailyReminder', 'sendWeeklyReport', 'sendMonthlyReport'];
  ScriptApp.getProjectTriggers().forEach(trigger => {
    if (managed.includes(trigger.getHandlerFunction())) {
      ScriptApp.deleteTrigger(trigger);
    }
  });

  // 每日 21:00 ~ 22:00 記帳提醒 / 今日小結
  ScriptApp.newTrigger('sendDailyReminder')
    .timeBased()
    .everyDays(1)
    .atHour(21)
    .create();

  // 每週日 20:00 ~ 21:00 每週消費週報
  ScriptApp.newTrigger('sendWeeklyReport')
    .timeBased()
    .onWeekDay(ScriptApp.WeekDay.SUNDAY)
    .atHour(20)
    .create();

  // 每月 1 日 09:00 ~ 10:00 上月結算 & 本月提醒
  ScriptApp.newTrigger('sendMonthlyReport')
    .timeBased()
    .onMonthDay(1)
    .atHour(9)
    .create();

  Logger.log('✅ Triggers installed: sendDailyReminder (21:00 daily), sendWeeklyReport (Sun 20:00), sendMonthlyReport (1st 09:00)');
}
