# FreeLLMAPI on Android (Termux)

FreeLLMAPI runs locally on an Android device inside [Termux](https://termux.dev/)
as a localhost-only OpenAI-compatible gateway for an on-device AI app. This guide
covers the headless, no-dashboard setup an Android app can use: generate one JSON
config file, start the server, and point your app at `http://127.0.0.1:3001/v1`.

## Prerequisites

- Android 7 or newer
- About 1 GB of free storage
- [Termux from F-Droid](https://f-droid.org/packages/com.termux/) (the Play Store
  build is outdated)
- Node.js 22.13 or newer (Node 24 LTS recommended)

```bash
pkg update && pkg upgrade -y
pkg install -y nodejs-lts git
git clone https://github.com/tashfeenahmed/freellmapi.git
cd freellmapi
npm install --no-audit --no-fund
```

The optional `better-sqlite3` warning is harmless on Android; the server falls
back to Node's built-in SQLite driver.

## Localhost-only binding (Task 1)

The server binds to **127.0.0.1 by default**, so the gateway is only reachable
from this device. Override with `BIND_HOST` (or the legacy `HOST`):

```bash
BIND_HOST=127.0.0.1 npm run start        # localhost only (default)
BIND_HOST=0.0.0.0 npm run start          # expose to LAN (trusted networks only)
```

The unified `freellmapi-...` bearer token is still enforced on every `/v1`
inference request — there is no unauthenticated inference path.

## Headless mode (Task 2)

Set `HEADLESS=true` to skip serving the React dashboard. The server starts
faster and uses less RAM/battery; all `/v1` inference endpoints still work.

```bash
HEADLESS=true BIND_HOST=127.0.0.1 npm run start
```

For a fully hands-off install, combine `HEADLESS=true` with a declarative config
file (`FREEAPI_CONFIG_PATH` or `FREEAPI_CONFIG_JSON`). The config is applied
idempotently on every boot, before the HTTP listener starts, so an Android app
can ship a single JSON file and have providers, keys, and the unified key ready
with no manual dashboard setup.

## Config JSON schema

The config JSON (loaded from `FREEAPI_CONFIG_PATH` or `FREEAPI_CONFIG_JSON`)
supports these top-level keys:

| Key | Type | Description |
|-----|------|-------------|
| `unifiedKey` | string | The `freellmapi-...` bearer key clients send on `/v1`. Overwrites the boot-generated key. |
| `keys` | array | Provider API keys: `{ platform, key, label?, baseUrl?, enabled? }`. `baseUrl` required for `custom`. |
| `customProviders` | array | `{ baseUrl, apiKey?, label?, models[] }` — register a custom OpenAI-compatible endpoint with its models. |
| `models` | array | Edit/add catalog models: `{ platform, modelId, contextWindow, rpmLimit, rpdLimit, tpmLimit, tpdLimit, supportsVision, supportsTools, enabled, ... }`. |
| `fallback` | array | Fallback-chain entries: `{ platform, modelId, endpoint?, priority?, enabled? }`. |
| `routing` | object | `{ strategy, weights?, keySelectionStrategy? }`. |
| `admin` | object | `{ email, password }` — creates the first dashboard account (only while none exists). |
| `license` | string | freellmapi.co Premium key (optional). |
| `oidc` | object | Optional OIDC SSO for the dashboard. |

All `limits` are per-model rate limits (`rpm`, `rpd`, `tpm`, `tpd`). `contextWindow`
is the model's context window in tokens. `supportsVision` / `supportsTools`
advertise capabilities to clients.

### Example config

Save this as `~/.config/freellmapi/config.json` (or anywhere Termux can read):

```json
{
  "unifiedKey": "freellmapi-abcd1234efgh5678ijkl9012mnop3456",
  "routing": {
    "strategy": "balanced",
    "keySelectionStrategy": "least-remaining"
  },
  "keys": [
    { "platform": "groq", "key": "gsk_...", "label": "main", "enabled": true },
    { "platform": "custom", "key": "sk-llama...", "label": "llama.cpp", "baseUrl": "http://127.0.0.1:11434/v1", "enabled": true }
  ],
  "customProviders": [
    {
      "baseUrl": "http://127.0.0.1:11434/v1",
      "label": "llama.cpp",
      "models": [
        { "modelId": "llama-3.1-8b", "contextWindow": 131072, "supportsTools": true }
      ]
    }
  ],
  "models": [
    { "platform": "groq", "modelId": "llama-3.1-8b-instant", "contextWindow": 131072, "supportsTools": true, "rpmLimit": 30 }
  ],
  "fallback": [
    { "platform": "groq", "modelId": "llama-3.1-8b-instant", "priority": 1, "enabled": true },
    { "platform": "custom", "modelId": "llama-3.1-8b", "priority": 2, "enabled": true }
  ]
}
```

Start headless with that config:

```bash
HEADLESS=true BIND_HOST=127.0.0.1 \
  FREEAPI_CONFIG_PATH=$HOME/.config/freellmapi/config.json \
  npm run start
```

Your app then connects to `http://127.0.0.1:3001/v1` with the bearer token
`freellmapi-abcd1234efgh5678ijkl9012mnop3456`.

## Health endpoint

`GET http://127.0.0.1:3001/health` returns JSON (`status`, `uptime`, number of
healthy providers) with no auth required. Because the server binds to loopback,
it is only reachable from this device.

## Termux:Boot example

Install [Termux:Boot](https://f-droid.org/packages/com.termux.boot/) and the
Termux:API add-on, then enable boot scripts in Termux:

```bash
pkg install -y termux-api
termux-wake-lock
```

Create `~/.termux/boot/freellmapi.sh`:

```bash
#!/data/data/com.termux/files/usr/bin/sh
# Start FreeLLMAPI headless on boot, keep the CPU awake, log to a file.
cd $HOME/freellmapi
export HEADLESS=true
export BIND_HOST=127.0.0.1
export FREEAPI_CONFIG_PATH=$HOME/.config/freellmapi/config.json
nohup npm run start > $HOME/freellmapi.log 2>&1 &
echo $! > $HOME/freellmapi.pid
termux-wake-lock
```

Make it executable:

```bash
chmod +x ~/.termux/boot/freellmapi.sh
```

On every reboot Termux:Boot runs this script, acquiring a wake lock and starting
the server in the background (PID in `freellmapi.pid`, logs in `freellmapi.log`).

Use the provided `scripts/termux-stop.sh` to stop the server and release the
wake lock. Disable battery optimization for Termux in Android settings so the
process is not killed when the screen turns off.

## Testing on Termux

```bash
# Build
npm run build -w server

# Start headless
HEADLESS=true BIND_HOST=127.0.0.1 FREEAPI_CONFIG_PATH=config.json npm run start -w server

# Health check (no auth, localhost only)
curl -s http://127.0.0.1:3001/health

# Completion (requires the unified key)
curl -s http://127.0.0.1:3001/v1/chat/completions \
  -H "Authorization: Bearer freellmapi-..." \
  -H "Content-Type: application/json" \
  -d '{"model":"auto","messages":[{"role":"user","content":"hi"}]}'
```

Run the compatibility suite with `node scripts/test-compat.js` once providers
are configured (Task 5).