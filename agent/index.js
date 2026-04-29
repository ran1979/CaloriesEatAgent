require('dotenv').config();
const express = require('express');
const axios = require('axios');
const fs = require('fs');
const path = require('path');

const app = express();
app.use(express.json());

// ── Config ────────────────────────────────────────────────────────────────────
const DATA_DIR = path.resolve(__dirname, 'data');
const PROFILE_PATH = path.join(DATA_DIR, 'profile.json');
const LOG_PATH = path.join(DATA_DIR, 'daily-log.json');

const TELEGRAM_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const OWNER_ID = parseInt(process.env.TELEGRAM_OWNER_ID, 10);
const TELEGRAM_API = `https://api.telegram.org/bot${TELEGRAM_TOKEN}`;

const AI_PROVIDER = (process.env.AI_PROVIDER || 'gemini').toLowerCase();
const GEMINI_KEY = process.env.GEMINI_API_KEY;
const OLLAMA_URL = (process.env.OLLAMA_BASE_URL || 'http://host.docker.internal:11434').replace(/\/$/, '');
const OLLAMA_MODEL = process.env.OLLAMA_MODEL || 'llama3.2';

if (!TELEGRAM_TOKEN || !OWNER_ID) {
  console.error('Missing required env vars: TELEGRAM_BOT_TOKEN, TELEGRAM_OWNER_ID');
  process.exit(1);
}
if (AI_PROVIDER === 'gemini' && !GEMINI_KEY) {
  console.error('GEMINI_API_KEY is required when AI_PROVIDER=gemini.');
  process.exit(1);
}

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

// ── File helpers ──────────────────────────────────────────────────────────────
function today() {
  return new Date().toISOString().split('T')[0];
}

function readProfile() {
  try { return JSON.parse(fs.readFileSync(PROFILE_PATH, 'utf8')); }
  catch { return null; }
}

function writeProfile(data) {
  fs.writeFileSync(PROFILE_PATH, JSON.stringify(data, null, 2));
}

function emptyLog() {
  return { date: today(), items: [], total: 0, totalProtein: 0, totalCarbs: 0, totalFat: 0, totalFiber: 0 };
}

function readLog() {
  try {
    const log = JSON.parse(fs.readFileSync(LOG_PATH, 'utf8'));
    if (log.date !== today()) return emptyLog();
    return { totalProtein: 0, totalCarbs: 0, totalFat: 0, totalFiber: 0, ...log };
  } catch {
    return emptyLog();
  }
}

function writeLog(log) {
  fs.writeFileSync(LOG_PATH, JSON.stringify(log, null, 2));
}

// ── Telegram API ──────────────────────────────────────────────────────────────
async function sendMessage(chatId, text) {
  await axios.post(`${TELEGRAM_API}/sendMessage`, {
    chat_id: chatId,
    text,
    parse_mode: 'Markdown'
  });
}

// ── AI providers ──────────────────────────────────────────────────────────────
function buildPrompt(profile, log, userMessage) {
  const historyText = log.items.length
    ? log.items.map(i => `${i.food} (${i.calories} kcal)`).join(', ')
    : 'nothing yet';

  return `You are a precise calorie tracking assistant.

User Profile:
- Age: ${profile.age} years
- Weight: ${profile.weight} kg
- Height: ${profile.height} cm
- Daily Calorie Goal: ${profile.dailyGoal} kcal

Today's food history: ${historyText}
Calories consumed so far today: ${log.total} kcal

New message from user: "${userMessage}"

Extract all food items mentioned in the message and estimate their nutrition.
Return ONLY a JSON object — no markdown, no explanation:
{
  "food_items": ["descriptive item 1", "descriptive item 2"],
  "calories_added": <integer, kcal for items in THIS message only>,
  "protein_added": <integer, grams of protein>,
  "carbs_added": <integer, grams of carbohydrates>,
  "fat_added": <integer, grams of fat>,
  "fiber_added": <integer, grams of fiber>,
  "total_today": <integer, ${log.total} + calories_added>,
  "remaining_calories": <integer, ${profile.dailyGoal} - total_today>
}
If no food items are found, return food_items as [] and all numeric fields as 0.`;
}

async function callGemini(prompt) {
  const res = await axios.post(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${GEMINI_KEY}`,
    {
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0.1 }
    }
  );
  return res.data.candidates[0].content.parts[0].text;
}

async function callOllama(prompt) {
  const res = await axios.post(
    `${OLLAMA_URL}/api/chat`,
    {
      model: OLLAMA_MODEL,
      messages: [{ role: 'user', content: prompt }],
      format: 'json',
      stream: false,
      options: { temperature: 0.1 }
    }
  );
  return res.data.message.content;
}

async function callAI(profile, log, userMessage) {
  const prompt = buildPrompt(profile, log, userMessage);
  const raw = AI_PROVIDER === 'ollama'
    ? await callOllama(prompt)
    : await callGemini(prompt);
  return JSON.parse(raw);
}

// ── Onboarding ────────────────────────────────────────────────────────────────
const STEPS = ['age', 'weight', 'height', 'dailyGoal'];

const PROMPTS = {
  age:       '👋 Welcome! Let me set up your profile first.\n\nWhat is your *age* (in years)?',
  weight:    '⚖️ Got it! What is your *weight* (in kg)?',
  height:    '📏 What is your *height* (in cm)?',
  dailyGoal: '🎯 Last one! What is your *daily calorie goal* (kcal)?\n_Tip: ~2000 for women, ~2500 for men_'
};

const onboardingState = {};

async function handleOnboarding(chatId, text) {
  if (!onboardingState[chatId]) {
    onboardingState[chatId] = { step: 0, data: {} };
    await sendMessage(chatId, PROMPTS.age);
    return;
  }

  const state = onboardingState[chatId];
  const field = STEPS[state.step];
  const value = parseFloat(text.trim().replace(',', '.'));

  if (isNaN(value) || value <= 0) {
    await sendMessage(chatId, `❌ Please enter a valid number for *${field}*.`);
    return;
  }

  state.data[field] = value;
  state.step += 1;

  if (state.step < STEPS.length) {
    await sendMessage(chatId, PROMPTS[STEPS[state.step]]);
    return;
  }

  writeProfile(state.data);
  delete onboardingState[chatId];

  await sendMessage(chatId, [
    '✅ *Profile saved!*',
    '',
    `👤 Age: ${state.data.age} yrs`,
    `⚖️ Weight: ${state.data.weight} kg`,
    `📏 Height: ${state.data.height} cm`,
    `🎯 Daily Goal: ${state.data.dailyGoal} kcal`,
    '',
    "You're all set! Tell me what you eat and I'll track your calories. 🥗"
  ].join('\n'));
}

// ── Food tracking ─────────────────────────────────────────────────────────────
async function handleFoodMessage(chatId, text) {
  const profile = readProfile();
  const log = readLog();

  let result;
  try {
    result = await callAI(profile, log, text);
  } catch (err) {
    console.error('AI error:', err.response?.data || err.message);
    await sendMessage(chatId, '⚠️ Could not analyze your message. Try something like:\n_"I had 2 scrambled eggs, toast and coffee"_');
    return;
  }

  if (!result.food_items || result.food_items.length === 0) {
    await sendMessage(chatId, "🤔 I didn't detect any food in your message.\n\nTell me what you ate! e.g. _\"Had rice and grilled chicken for lunch\"_");
    return;
  }

  const newTotal = log.total + result.calories_added;
  const remaining = profile.dailyGoal - newTotal;
  const newProtein = (log.totalProtein || 0) + (result.protein_added || 0);
  const newCarbs   = (log.totalCarbs   || 0) + (result.carbs_added   || 0);
  const newFat     = (log.totalFat     || 0) + (result.fat_added     || 0);
  const newFiber   = (log.totalFiber   || 0) + (result.fiber_added   || 0);

  log.items.push({
    food: result.food_items.join(', '),
    calories: result.calories_added,
    protein: result.protein_added || 0,
    carbs: result.carbs_added || 0,
    fat: result.fat_added || 0,
    fiber: result.fiber_added || 0,
    time: new Date().toISOString()
  });
  log.total = newTotal;
  log.totalProtein = newProtein;
  log.totalCarbs = newCarbs;
  log.totalFat = newFat;
  log.totalFiber = newFiber;
  writeLog(log);

  const statusEmoji = remaining < 0 ? '🔴' : remaining < 200 ? '🟡' : '🟢';
  const overGoalLine = remaining < 0
    ? `\n⚠️ *${Math.abs(remaining)} kcal over your daily goal!*`
    : '';

  await sendMessage(chatId, [
    '✅ *Logged!*',
    '',
    `🍽️ *Food:* ${result.food_items.join(', ')}`,
    `➕ *Added:* ${result.calories_added} kcal  |  🥩 ${result.protein_added || 0}g protein  |  🌾 ${result.carbs_added || 0}g carbs  |  🧈 ${result.fat_added || 0}g fat  |  🌿 ${result.fiber_added || 0}g fiber`,
    '',
    `📊 *Today's totals:*`,
    `🔥 Calories: ${newTotal} / ${profile.dailyGoal} kcal   ${statusEmoji} ${remaining} remaining${overGoalLine}`,
    `🥩 Protein: ${newProtein}g   🌾 Carbs: ${newCarbs}g   🧈 Fat: ${newFat}g   🌿 Fiber: ${newFiber}g`
  ].join('\n'));
}

// ── Message handler ───────────────────────────────────────────────────────────
async function handleUpdate(update) {
  const msg = update.message;
  if (!msg || !msg.text) return;

  const chatId = msg.chat.id;
  const text = msg.text;

  if (chatId !== OWNER_ID) {
    console.log(`[ignored] message from unauthorized chat_id=${chatId}`);
    return;
  }

  const profile = readProfile();
  const inOnboarding = !profile || onboardingState[chatId];

  if (inOnboarding) {
    await handleOnboarding(chatId, text);
  } else {
    await handleFoodMessage(chatId, text);
  }
}

// ── Long polling ──────────────────────────────────────────────────────────────
let offset = 0;

async function poll() {
  try {
    const res = await axios.get(`${TELEGRAM_API}/getUpdates`, {
      params: { offset, timeout: 30, allowed_updates: ['message'] },
      timeout: 35000
    });
    for (const update of res.data.result) {
      offset = update.update_id + 1;
      handleUpdate(update).catch(err => console.error('Handler error:', err.message));
    }
  } catch (err) {
    if (err.code !== 'ECONNABORTED' && err.code !== 'ETIMEDOUT') {
      console.error('Poll error:', err.message);
      await new Promise(r => setTimeout(r, 5000));
    }
  }
  setImmediate(poll);
}

// ── Health endpoint ───────────────────────────────────────────────────────────
app.get('/health', (_, res) => {
  res.json({ status: 'ok', owner: OWNER_ID, ai: AI_PROVIDER, time: new Date().toISOString() });
});

// ── Start ─────────────────────────────────────────────────────────────────────
const PORT = parseInt(process.env.PORT || '3000', 10);
app.listen(PORT, () => {
  console.log(`Calorie agent listening on :${PORT}`);
  console.log(`Owner chat_id: ${OWNER_ID}`);
  console.log(`AI provider : ${AI_PROVIDER}${AI_PROVIDER === 'ollama' ? ` (${OLLAMA_URL}, model: ${OLLAMA_MODEL})` : ''}`);
  poll();
  console.log('Telegram polling started');
});
