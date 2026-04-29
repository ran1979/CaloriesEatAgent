# AgentEat — Telegram Calorie Tracker

Telegram bot that tracks your daily calorie intake via natural language. Send a message like _"had 2 eggs and toast"_ and it logs it, totals it, and tells you what's left for the day.

---

## Tech Stack

| Layer | Technology |
|---|---|
| Messaging | Telegram Bot API (long polling) |
| Agent runtime | Node.js 20 + Express |
| AI / NLP | Google Gemini 1.5 Flash or Ollama (local) |
| Persistence | JSON files (profile + daily log) via Docker volume |
| Containerization | Docker + Docker Compose |

---

## How It Works

1. **Onboarding** — First message triggers a short setup flow: age, weight, height, daily calorie goal. Saved to `profile.json`.
2. **Tracking** — Every subsequent message is analyzed by the AI, which extracts food items and estimates calories, protein, carbs, fat, and fiber. Results are logged and a full nutrition summary is sent back.
3. **Daily reset** — Log resets automatically at midnight. Profile is kept indefinitely.
4. **Single-user** — Bot only responds to the Telegram user ID set in `TELEGRAM_OWNER_ID`. All other messages are silently ignored.

### Example conversation

```
You:   I had oatmeal with banana and a black coffee
Bot:   ✅ Logged!

       🍽️ Food: oatmeal with banana, black coffee
       ➕ Added: 380 kcal  |  🥩 10g protein  |  🌾 68g carbs  |  🧈 6g fat  |  🌿 7g fiber

       📊 Today's totals:
       🔥 Calories: 380 / 2000 kcal   🟢 1620 remaining
       🥩 Protein: 10g   🌾 Carbs: 68g   🧈 Fat: 6g   🌿 Fiber: 7g

You:   lunch was grilled chicken, rice and salad
Bot:   ✅ Logged!

       🍽️ Food: grilled chicken, white rice, garden salad
       ➕ Added: 650 kcal  |  🥩 45g protein  |  🌾 70g carbs  |  🧈 12g fat  |  🌿 4g fiber

       📊 Today's totals:
       🔥 Calories: 1030 / 2000 kcal   🟢 970 remaining
       🥩 Protein: 55g   🌾 Carbs: 138g   🧈 Fat: 18g   🌿 Fiber: 11g
```

### Architecture

```mermaid
flowchart TD
    TG([📱 Telegram])

    subgraph docker["Docker Compose"]
        subgraph agent["calorie-agent :3000"]
            POLL["Long polling\n(getUpdates)"]
            OB["Onboarding\nflow"]
            TR["Food tracking\nflow"]
            FS[("profile.json\ndaily-log.json")]
        end
    end

    AI["☁️ Gemini 1.5 Flash\nor 🖥️ Ollama (local)"]

    TG -->|"message"| POLL
    POLL -->|"no profile"| OB
    POLL -->|"profile exists"| TR
    OB -->|"save profile"| FS
    TR -->|"read log + profile"| FS
    TR -->|"food prompt"| AI
    AI -->|"calories JSON"| TR
    TR -->|"write log"| FS
    TR -->|"sendMessage"| TG
    OB -->|"sendMessage"| TG
```

---

## Quick Start

### Prerequisites

- Docker + Docker Compose
- A Telegram account
- A Gemini API key (free) — or Ollama running locally

### 1. Create a Telegram bot

1. Open Telegram and message **@BotFather**
2. Send `/newbot` and follow the prompts
3. Copy the bot token — looks like `123456789:ABCdef...`

### 2. Get your Telegram user ID

Message **@userinfobot** on Telegram. It replies with your numeric user ID (e.g. `123456789`).

### 3. Get a Gemini API key (free)

Go to [https://aistudio.google.com/app/apikey](https://aistudio.google.com/app/apikey), sign in, create a key.

### 4. Clone and configure

```bash
git clone <repo-url>
cd agenteat
cp .env.example .env
```

Edit `.env`:

| Variable | Description |
|---|---|
| `TELEGRAM_BOT_TOKEN` | Token from @BotFather |
| `TELEGRAM_OWNER_ID` | Your numeric Telegram user ID from @userinfobot |
| `GEMINI_API_KEY` | Your Google AI Studio API key |

### 5. Start

```bash
docker compose up -d
```

First run pulls the Node image (~30 seconds). Then open your bot in Telegram and send any message — it starts onboarding.

### Useful commands

```bash
# View agent logs
docker compose logs -f calorie-agent

# Check agent health
curl http://localhost:3000/health

# Stop
docker compose down

# Full reset (wipes all data)
docker compose down -v
```

### Reset your profile

```bash
docker compose exec calorie-agent rm /app/data/profile.json
```

Onboarding triggers again on next message.

---

## Using Ollama (local AI, no API key needed)

**1. Install Ollama** — [https://ollama.com/download](https://ollama.com/download)

**2. Pull a model**

```bash
ollama pull llama3.2
# or: ollama pull mistral
# or: ollama pull gemma2
```

**3. Set in `.env`**

```env
AI_PROVIDER=ollama
OLLAMA_MODEL=llama3.2

# Mac/Windows (Docker Desktop):
OLLAMA_BASE_URL=http://host.docker.internal:11434

# Linux:
OLLAMA_BASE_URL=http://172.17.0.1:11434
```

Leave `GEMINI_API_KEY` empty.

> Smaller models (≤7B) may mis-estimate calories or return malformed JSON occasionally. `llama3.2` (3B) works but `mistral` or `gemma2:9b` are more reliable for structured output.

---

## Troubleshooting

| Problem | Fix |
|---|---|
| Bot doesn't respond | Check `TELEGRAM_OWNER_ID` is your numeric ID (not a username) |
| `docker compose ps` shows `exited` | Run `docker compose logs calorie-agent` to see the error |
| Bot token invalid | Re-copy token from @BotFather, no extra spaces |
| AI returns garbage | Verify `GEMINI_API_KEY` or that Ollama is running with the right model pulled |
| Want a fresh start | `docker compose down -v` then `docker compose up -d` |
