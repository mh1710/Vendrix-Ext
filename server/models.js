const providers = {
  gemini: { key: 'GEMINI_API_KEY', model: 'GEMINI_MODEL', defaultModel: 'gemini-3.1-flash-lite', label: 'Gemini' },
  openai: { key: 'OPENAI_API_KEY', model: 'OPENAI_MODEL', defaultModel: 'gpt-5-mini', label: 'GPT (OpenAI)' },
  groq: { key: 'GROQ_API_KEY', model: 'GROQ_MODEL', defaultModel: 'openai/gpt-oss-20b', label: 'Groq' },
};

export function createTextModel(env = process.env, fetcher = fetch) {
  const selected = env.VENDRIX_LLM_PROVIDER?.trim().toLowerCase() ||
    Object.keys(providers).find((name) => env[providers[name].key]?.trim());
  if (!selected) return null;
  if (!Object.hasOwn(providers, selected)) throw new Error('VENDRIX_LLM_PROVIDER deve ser gemini, openai ou groq.');
  const config = providers[selected];
  const key = env[config.key]?.trim();
  if (!key) throw new Error(`Defina ${config.key} para usar ${config.label}.`);
  const model = env[config.model]?.trim() || config.defaultModel;

  async function generate({ instruction, input, json = false, maxOutputTokens, timeoutMs = 12_000, signal }) {
    const content = JSON.stringify(input);
    const format = json ? { type: 'json_object' } : undefined;
    const headers = { 'Content-Type': 'application/json' };
    let url;
    let body;
    if (selected === 'gemini') {
      url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
      headers['x-goog-api-key'] = key;
      body = {
        systemInstruction: { parts: [{ text: instruction }] },
        contents: [{ role: 'user', parts: [{ text: content }] }],
        generationConfig: { maxOutputTokens, responseMimeType: json ? 'application/json' : undefined },
      };
    } else if (selected === 'openai') {
      url = 'https://api.openai.com/v1/responses';
      headers.Authorization = `Bearer ${key}`;
      body = {
        model, instructions: instruction, input: content, store: false, max_output_tokens: maxOutputTokens,
        text: json ? { format } : undefined,
        reasoning: /^gpt-5-mini(?:-|$)/.test(model) ? { effort: 'minimal' } : undefined,
      };
    } else {
      url = 'https://api.groq.com/openai/v1/chat/completions';
      headers.Authorization = `Bearer ${key}`;
      body = {
        model, max_completion_tokens: maxOutputTokens, response_format: format,
        messages: [{ role: 'system', content: instruction }, { role: 'user', content }],
        ...(/^openai\/gpt-oss-(20|120)b$/.test(model) ? { reasoning_effort: 'low', include_reasoning: false } : {}),
      };
    }

    const timeout = AbortSignal.timeout(timeoutMs);
    const response = await fetcher(url, {
      method: 'POST', headers, body: JSON.stringify(body), redirect: 'error',
      signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
    });
    if (!response.ok) {
      const error = new Error(`${config.label} retornou HTTP ${response.status}.`);
      error.status = response.status;
      const retrySeconds = Number(response.headers.get('retry-after'));
      if (response.status === 429) error.retryAfterMs = Number.isFinite(retrySeconds) && retrySeconds > 0
        ? Math.min(retrySeconds * 1000, 86_400_000) : 60_000;
      throw error;
    }
    const data = await response.json();
    let answer;
    if (selected === 'gemini') {
      const candidate = data.candidates?.[0];
      if (candidate?.finishReason === 'STOP') {
        answer = candidate.content?.parts?.filter((part) => !part.thought).map((part) => part.text ?? '').join('');
      }
    } else if (selected === 'openai') {
      if (data.status === 'completed') {
        answer = data.output?.filter((item) => item.type === 'message')
          .flatMap((item) => item.content).filter((item) => item.type === 'output_text').map((item) => item.text).join('');
      }
    } else if (data.choices?.[0]?.finish_reason === 'stop') {
      answer = data.choices[0].message?.content;
    }
    if (typeof answer !== 'string' || !answer.trim()) throw new Error(`${config.label} não devolveu uma resposta completa.`);
    return answer.trim();
  }

  return { name: selected, label: config.label, generate, summaryInputChars: selected === 'groq' ? 6_000 : 200_000 };
}
