#!/usr/bin/env node
/**
 * scripts/test-compat.js
 *
 * Streaming + tool-calling reliability report for FreeLLMAPI.
 *
 * For each configured provider/model it reports pass/fail for:
 *   (a) normal (non-streaming) chat completion
 *   (b) SSE streaming completes with a final [DONE]
 *   (c) a simple function/tool-call round trip
 *
 * It does NOT fix providers — it only reports. If a failure is an obvious
 * small bug in our translation layer, fix it separately and re-run.
 *
 * Usage:
 *   FREEAPI_UNIFIED_KEY=<key> node scripts/test-compat.js
 *   FREEAPI_UNIFIED_KEY=<key> BASE_URL=http://127.0.0.1:3001 node scripts/test-compat.js
 *
 * Pure JS (node:fetch) — no native compilation, runs on Termux/Android.
 */

const BASE_URL = (process.env.BASE_URL || 'http://127.0.0.1:3001').replace(/\/+$/, '');
const API_KEY = process.env.FREEAPI_UNIFIED_KEY || process.env.UNIFIED_API_KEY || '';
const TIMEOUT_MS = 60_000;

function pad(s, n) {
  return (s + ' '.repeat(n)).slice(0, n);
}

async function fetchJson(path, init = {}) {
  const res = await fetch(`${BASE_URL}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${API_KEY}`,
      ...init.headers,
    },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  let body;
  try {
    body = await res.json();
  } catch {
    body = await res.text();
  }
  return { ok: res.ok, status: res.status, body };
}

async function fetchText(path, init = {}) {
  const res = await fetch(`${BASE_URL}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${API_KEY}`,
      ...init.headers,
    },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  return { ok: res.ok, status: res.status, text: await res.text() };
}

const TEST_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'echo_tool',
      description: 'Echoes back the given word.',
      parameters: {
        type: 'object',
        properties: { word: { type: 'string', description: 'A word to echo' } },
        required: ['word'],
      },
    },
  },
];

function providerOf(modelId) {
  const m = String(modelId).match(/^([a-z0-9]+)[\/:-]/i);
  return m ? m[1].toLowerCase() : String(modelId).toLowerCase();
async function main() {
  if (!API_KEY) {
    console.error('Set FREEAPI_UNIFIED_KEY to your freellmapi-... bearer token.');
    process.exit(1);
  }

  const modelsRes = await fetchJson('/v1/models?available=true');
  if (!modelsRes.ok) {
    console.error(`GET /v1/models failed: HTTP ${modelsRes.status} ${JSON.stringify(modelsRes.body)}`);
    process.exit(1);
  }
  const models = (modelsRes.body.data || []).filter((m) => m.available !== false);
  if (models.length === 0) {
    console.log('No available models found. Configure at least one provider key and model first.');
    return;
  }

  const rows = [];
  let passCount = 0;
  let failCount = 0;

  for (const model of models) {
    const modelId = model.id;
    const provider = providerOf(modelId);
    const r = { provider, model: modelId, chat: 'FAIL', stream: 'FAIL', tool: 'FAIL' };

    try {
      const chat = await fetchJson('/v1/chat/completions', {
        method: 'POST',
        body: JSON.stringify({
          model: modelId,
          messages: [{ role: 'user', content: 'Say exactly: ping' }],
          max_tokens: 8,
          stream: false,
        }),
      });
      const content = chat.ok && chat.body && chat.body.choices && chat.body.choices[0]
        ? chat.body.choices[0].message?.content ?? ''
        : '';
      r.chat = chat.ok && typeof content === 'string' && content.length > 0 ? 'PASS' : `FAIL (HTTP ${chat.status})`;
    } catch (err) {
      r.chat = `FAIL (${err.message})`;
    }

    await new Promise((res) => setTimeout(res, 250));

    try {
      const stream = await fetchText('/v1/chat/completions', {
        method: 'POST',
        body: JSON.stringify({
          model: modelId,
          messages: [{ role: 'user', content: 'Count to three' }],
          max_tokens: 16,
          stream: true,
        }),
      });
      const text = stream.text;
      const hasDone = /\b\[DONE\]\b/.test(text);
      if (stream.ok && text.length > 0 && hasDone) {
        r.stream = 'PASS';
      } else if (!stream.ok) {
        r.stream = `FAIL (HTTP ${stream.status})`;
      } else if (!hasDone) {
        r.stream = 'FAIL (no [DONE])';
      } else {
        r.stream = 'FAIL (empty body)';
      }
    } catch (err) {
      r.stream = `FAIL (${err.message})`;
    }

    await new Promise((res) => setTimeout(res, 250));

    try {
      const tool = await fetchJson('/v1/chat/completions', {
        method: 'POST',
        body: JSON.stringify({
          model: modelId,
          messages: [{ role: 'user', content: 'Use the echo_tool with word "hello"' }],
          tools: TEST_TOOLS,
          tool_choice: 'required',
          max_tokens: 64,
          stream: false,
        }),
      });
      const choice = tool.ok && tool.body && tool.body.choices && tool.body.choices[0]
        ? tool.body.choices[0].message
        : null;
      const calls = choice && Array.isArray(choice.tool_calls) ? choice.tool_calls : [];
      const echoed = calls.some((c) => c.function && c.function.name === 'echo_tool');
      if (tool.ok && calls.length > 0 && echoed) {
        r.tool = 'PASS';
      } else if (!tool.ok) {
        r.tool = `FAIL (HTTP ${tool.status})`;
      } else if (calls.length === 0) {
        r.tool = 'FAIL (no tool_calls)';
      } else {
        r.tool = 'FAIL (no echo_tool call)';
      }
    } catch (err) {
      r.tool = `FAIL (${err.message})`;
    }

    const allPass = r.chat === 'PASS' && r.stream === 'PASS' && r.tool === 'PASS';
    passCount += allPass ? 1 : 0;
    failCount += allPass ? 0 : 1;
    rows.push(r);
  }

  const widths = {
    provider: Math.max(...rows.map((r) => r.provider.length), 'provider'.length),
    model: Math.max(...rows.map((r) => r.model.length), 'model'.length),
  };
  const header = ` ${pad('provider', widths.provider)} | ${pad('model', widths.model)} | chat  | stream | tool   `;
  const sep = header.replace(/[^|]/g, '-');
  console.log(`\nCompatibility report — ${models.length} model(s) against ${BASE_URL}\n`);
  console.log(header);
  console.log(sep);
  for (const r of rows) {
    console.log(
      ` ${pad(r.provider, widths.provider)} | ${pad(r.model, widths.model)} | ${pad(r.chat, 5)} | ${pad(r.stream, 6)} | ${pad(r.tool, 6)} `,
    );
  }
  console.log(sep);
  console.log(
    `Summary: ${passCount}/${models.length} fully passing, ${failCount} with at least one failure.\n`,
  );

  if (failCount > 0) process.exit(0);
}

main().catch((err) => {
  console.error('Fatal:', err);
  process.exit(1);
});
}