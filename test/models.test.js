import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTextModel } from '../server/models.js';
import { summarizeMeeting } from '../server/summary.js';

test('sends the request only to the selected model supplier using its REST format', async () => {
  const responseByProvider = {
    gemini: { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'resposta' }] } }] },
    openai: { status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: 'resposta' }] }] },
    groq: { choices: [{ finish_reason: 'stop', message: { content: 'resposta' } }] },
  };
  const endpoints = {
    gemini: 'generativelanguage.googleapis.com', openai: 'api.openai.com', groq: 'api.groq.com',
  };
  for (const provider of Object.keys(responseByProvider)) {
    const seen = [];
    const model = createTextModel({
      VENDRIX_LLM_PROVIDER: provider, GEMINI_API_KEY: 'fake-gemini', OPENAI_API_KEY: 'fake-openai', GROQ_API_KEY: 'fake-groq',
    }, async (url, options) => {
      seen.push(new URL(url).hostname);
      const body = JSON.parse(options.body);
      if (provider === 'gemini') {
        assert.equal(options.headers['x-goog-api-key'], 'fake-gemini');
        assert.equal(body.generationConfig.responseMimeType, 'application/json');
      } else {
        assert.equal(options.headers.Authorization, `Bearer fake-${provider}`);
        if (provider === 'openai') {
          assert.equal(body.store, false);
          assert.equal(body.text.format.type, 'json_object');
        } else {
          assert.equal(body.model, 'openai/gpt-oss-20b');
          assert.equal(body.include_reasoning, false);
          assert.equal(body.response_format.type, 'json_object');
        }
      }
      return Response.json(responseByProvider[provider]);
    });
    assert.equal(await model.generate({ instruction: 'Retorne JSON.', input: { teste: true }, json: true, maxOutputTokens: 256 }), 'resposta');
    assert.deepEqual(seen, [endpoints[provider]]);
  }
});

test('reports an API quota error without falling back to any other configured key', async () => {
  let requests = 0;
  const model = createTextModel({ VENDRIX_LLM_PROVIDER: 'groq', GROQ_API_KEY: 'fake-groq', GEMINI_API_KEY: 'fake-gemini' }, async () => {
    requests++;
    return new Response(null, { status: 429, headers: { 'Retry-After': '22' } });
  });
  await assert.rejects(model.generate({ input: {}, maxOutputTokens: 256 }), { status: 429, retryAfterMs: 22_000 });
  assert.equal(requests, 1);
});

test('labels sampled Groq summaries and includes excerpts across a long meeting', async () => {
  const segments = Array.from({ length: 120 }, (_, index) => ({
    startMs: index * 1000, speakerId: 'local', text: `trecho ${index} ${'texto '.repeat(55)}`,
  }));
  const summary = await summarizeMeeting({
    model: {
      summaryInputChars: 6000,
      async generate({ input }) {
        assert.equal(input.sampled, true);
        assert.ok(input.transcript.length <= 6000);
        assert.match(input.transcript, /trecho 0 /);
        assert.match(input.transcript, /trecho 119 /);
        return 'Resumo de teste';
      },
    },
    segments,
  });
  assert.match(summary, /baseado em trechos distribuídos/);
});
