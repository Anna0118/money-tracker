/**
 * Discord Slash Commands 一次性註冊腳本
 *
 * 使用方式：
 *   node scripts/register-commands.js
 *   （自動從 .env 讀取 DISCORD_BOT_TOKEN 和 DISCORD_APPLICATION_ID）
 *
 * 執行成功後，Slash Commands 會在 Discord 全域生效（約需 1 小時）。
 * 之後不需要再執行，除非要新增/修改指令。
 */

import { readFileSync } from 'fs';
import { resolve } from 'path';

// 手動載入 .env（不需要安裝額外套件）
try {
    const envPath = resolve(process.cwd(), '.env');
    const envContent = readFileSync(envPath, 'utf-8');
    envContent.split('\n').forEach(line => {
        const [key, ...rest] = line.split('=');
        if (key && rest.length) {
            process.env[key.trim()] = rest.join('=').trim();
        }
    });
} catch (_) {
    // .env 不存在時忽略，依賴系統環境變數
}

const TOKEN = process.env.DISCORD_BOT_TOKEN;
const APPLICATION_ID = process.env.DISCORD_APPLICATION_ID;

if (!TOKEN || !APPLICATION_ID) {
    console.error('❌ 請設定 DISCORD_BOT_TOKEN 和 DISCORD_APPLICATION_ID 環境變數');
    process.exit(1);
}

const commands = [
    {
        name: '支出',
        description: '記錄日常支出到 Google Sheets（即時回報預算與日均額度）',
        options: [
            {
                name: 'item',
                description: '項目名稱（例如：午餐、計程車）',
                type: 3, // STRING
                required: true,
            },
            {
                name: 'amount',
                description: '金額（新台幣）',
                type: 4, // INTEGER
                required: true,
                min_value: 1,
            },
            {
                name: 'category',
                description: '消費分類（不填將依項目關鍵字自動分類）',
                type: 3, // STRING
                required: false,
                choices: [
                    { name: '餐飲', value: '餐飲' },
                    { name: '交通', value: '交通' },
                    { name: '日用', value: '日用' },
                    { name: '購物', value: '購物' },
                    { name: '娛樂', value: '娛樂' },
                    { name: '醫療', value: '醫療' },
                    { name: '其他', value: '其他' },
                ],
            },
            {
                name: 'date',
                description: '補記日期（例如：昨天、前天、04-01、2026-04-01，不填預設今天）',
                type: 3, // STRING
                required: false,
            },
        ],
    },
    {
        name: '無消費',
        description: '打卡今天沒有花錢（維持連續記帳天數，避免提醒漏記）',
        options: [
            {
                name: 'date',
                description: '補打卡日期（例如：昨天、04-01，不填預設今天）',
                type: 3, // STRING
                required: false,
            },
        ],
    },
    {
        name: '撤銷',
        description: '刪除最後一筆記帳紀錄（打錯金額或項目時使用）',
    },
    {
        name: '小結',
        description: '查看今日消費小結、本月剩餘預算與連續記帳天數',
    },
    {
        name: '收入',
        description: '記錄本月收入（薪水、獎金等）',
        options: [
            {
                name: 'item',
                description: '項目名稱（例如：薪水、年終獎金）',
                type: 3,
                required: true,
            },
            {
                name: 'amount',
                description: '金額（新台幣）',
                type: 4,
                required: true,
            },
        ],
    },
    {
        name: '固定',
        description: '新增或更新每月固定支出（例如：房租、保險）',
        options: [
            {
                name: 'item',
                description: '項目名稱（例如：租金、健身房）',
                type: 3,
                required: true,
            },
            {
                name: 'amount',
                description: '每月固定金額',
                type: 4,
                required: true,
            },
        ],
    },
    {
        name: '預算',
        description: '設定本月可以花的預算上限',
        options: [
            {
                name: 'amount',
                description: '預算金額（新台幣）',
                type: 4,
                required: true,
            },
        ],
    },
    {
        name: '統計',
        description: '查看指定月份的收支統計',
        options: [
            {
                name: 'month',
                description: '月份（數字，不填預設本月，例如：3）',
                type: 4, // INTEGER
                required: false,
                min_value: 1,
                max_value: 12,
            },
        ],
    },
];

async function registerCommands() {
    const url = `https://discord.com/api/v10/applications/${APPLICATION_ID}/commands`;

    console.log(`📡 正在註冊 ${commands.length} 個 Slash Commands...`);

    const response = await fetch(url, {
        method: 'PUT',
        headers: {
            Authorization: `Bot ${TOKEN}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify(commands),
    });

    if (!response.ok) {
        const error = await response.text();
        console.error(`❌ 註冊失敗 (HTTP ${response.status}):`, error);
        process.exit(1);
    }

    const data = await response.json();
    console.log(`✅ 成功註冊 ${data.length} 個指令：`);
    data.forEach(cmd => console.log(`   • /${cmd.name} — ${cmd.description}`));
    console.log('\n⏳ 全域指令最長需要 1 小時生效，請耐心等候。');
}

registerCommands().catch(err => {
    console.error('❌ 發生錯誤:', err);
    process.exit(1);
});
