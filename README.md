# Vendrix para Google Meet

Extensão Chrome e servidor local para gravar reuniões do Google Meet. A extensão envia três canais, microfone, áudio da aba e vídeo da aba, e mostra transcrição e orientação no painel. O servidor salva áudio estéreo em WAV, vídeo em WebM e os resultados da análise. A transcrição em português com diarização, as sugestões e o resumo dependem da configuração dos provedores. [Plano de execução](PLANO-EXECUCAO.md)

## Teste local

1. Use Node.js 22.14 ou superior e Chrome 116 ou superior. No diretório `Vendrix/Extensao`, rode `npm ci` e `npm start`.
2. No Chrome da mesma máquina, abra `chrome://extensions`, ligue **Modo do desenvolvedor** e use **Carregar sem compactação** para selecionar `Vendrix/Extensao/extension`. Se já carregou a versão anterior, recarregue a extensão e reinicie o servidor com o código atual.
3. Entre em uma reunião de teste numa aba com URL `https://meet.google.com/abc-defg-hij`. Fixe a Vendrix na barra do Chrome e clique no ícone com a aba da reunião ativa.
4. Na primeira sessão, clique em **Autorizar microfone**, permita o acesso e volte à aba do Meet. Use o mesmo dispositivo de entrada padrão do sistema no Meet. Use fones de ouvido para reduzir o retorno de vozes remotas no microfone.
5. Com a concordância dos participantes, marque a confirmação e clique em **Iniciar gravação**. Verifique os níveis das duas trilhas no painel. Use **Encerrar gravação** antes de sair do Meet, ou feche a aba para interromper. O mudo do Meet afeta apenas o Meet. A captura da Vendrix usa o microfone diretamente.
6. Abra `recordings/<id-da-sessão>/` no servidor. A sessão inclui `audio.wav`, `video.webm`, `metadata.json`, `transcript.json`, `insights.json` e `summary.md` quando houver resumo. No WAV, o canal esquerdo é o microfone e o direito é o áudio da aba. O WebM contém apenas a imagem renderizada na aba do Meet, incluindo o compartilhamento de tela quando estiver visível. O áudio tem seu próprio arquivo. A captura usa os limites de 720p e 15 fps e um bitrate alvo de 800 kbit/s para vídeo.

O modo padrão grava só no servidor local, sem chamadas a provedores externos. O servidor escuta apenas em `127.0.0.1:8787`. O comando `npm test` verifica o protocolo e a persistência com áudio, vídeo e respostas de IA simulados.

A captura foi testada no Chrome for Testing com microfone sintético e uma aba de teste. O WAV continha sinal nas duas trilhas, o WebM reproduziu a imagem da aba a 1280 × 720 e o painel recebeu o resultado simulado. Navegar para outro código de reunião encerrou a captura e preservou os dados já recebidos. A validação com participantes reais e chaves de provedores está prevista no plano.

Duas sessões simuladas no Chrome também verificaram o cadastro do playbook, a sugestão com referências no modo flutuante e a recuperação de uma nota revisada na sessão seguinte.

## Painel flutuante

Use **Destacar painel** para abrir o copiloto em uma janela independente do Chrome. Você pode navegar em outras abas enquanto os eventos da sessão chegam nessa janela. Use **Manter no topo** na janela destacada para abrir o modo flutuante do Chrome, que permanece por cima enquanto a janela de origem estiver aberta. Fechar o painel ou a janela flutuante apenas fecha a visualização. Para parar a captura, use **Encerrar gravação** ou feche a aba do Meet. [Document Picture-in-Picture](https://developer.chrome.com/docs/web-platform/document-picture-in-picture)

## Provedores de transcrição e IA

Crie o arquivo `.env` **no diretório do servidor local** (`Vendrix/Extensao`). Copie o ID mostrado em `chrome://extensions`. O exemplo usa Groq para as sugestões, o sentimento expresso e o resumo, e Deepgram para transcrever os dois canais de áudio em tempo real.

```dotenv
VENDRIX_EXTENSION_ID=<id da sua extensão>
DEEPGRAM_API_KEY=<chave para transcrição em tempo real>
VENDRIX_LLM_PROVIDER=groq
GROQ_API_KEY=<chave de um projeto do Groq>
# GROQ_MODEL=openai/gpt-oss-20b
# VENDRIX_RECORDINGS_DIR=/caminho/local/para/sessoes
```

| `VENDRIX_LLM_PROVIDER` | Chave | Modelo padrão |
| --- | --- | --- |
| `gemini` | `GEMINI_API_KEY` | `gemini-3.1-flash-lite`, ajustável via `GEMINI_MODEL` |
| `openai` | `OPENAI_API_KEY` | `gpt-5-mini`, ajustável via `OPENAI_MODEL` |
| `groq` | `GROQ_API_KEY` | `openai/gpt-oss-20b`, ajustável via `GROQ_MODEL` |

Reinicie o servidor após trocar as chaves ou o provedor. Sem `VENDRIX_LLM_PROVIDER`, a chave disponível tem prioridade na ordem Gemini, OpenAI e Groq. Para usar o plano gratuito, forneça uma chave do **Free Plan do Groq**. As cotas dependem da organização e do modelo. Ao atingir um limite, a captura e a transcrição continuam. Em chamadas longas que ultrapassam o orçamento de entrada, o resumo identifica que foi produzido a partir de trechos distribuídos pela reunião. [Gemini GenerateContent](https://ai.google.dev/api/generate-content) · [OpenAI Responses](https://developers.openai.com/api/reference/resources/responses/methods/create) · [Limites do Groq](https://console.groq.com/docs/rate-limits)

O Deepgram recebe as duas trilhas mono de áudio e o provedor de IA selecionado recebe texto da transcrição. O copiloto inclui trechos recuperados da oportunidade e do playbook, além de sinais acústicos resumidos. O vídeo permanece no servidor Vendrix. Informe aos participantes quais dados são enviados e use sessões de teste autorizadas. [Deepgram Streaming](https://developers.deepgram.com/reference/speech-to-text/listen-streaming)

O painel rotula o microfone como **Você** e as vozes remotas como **Participante 1**, **Participante 2** e assim por diante. O áudio remoto capturado pelo Chrome é uma mistura, então a separação de falas sobrepostas depende da qualidade do diarizador. Trechos sem uma atribuição recebem **Voz remota**. Rótulos são válidos apenas dentro da sessão e não representam a identidade da pessoa. [Captura de áudio no Chrome](https://developer.chrome.com/docs/extensions/how-to/web-platform/screen-capture) · [Diarização no Deepgram](https://developers.deepgram.com/docs/diarization/)

## Memória e orientação durante a reunião

1. No painel, abra **Memória comercial** antes de gravar. Cadastre ou selecione uma oportunidade, salve o contexto do cliente e acrescente material no **Playbook de vendas**. A memória usa o ID configurado da extensão e grava em `recordings/memory.json` por padrão.
2. Comece a reunião. A sessão usa o contexto da oportunidade selecionada no início. A busca por termos recupera notas revisadas e trechos pertinentes do playbook com base nas falas recentes. As sugestões aparecem em **Orientação ao vivo**, com **Referências** e a opção **Dispensar**.
3. Durante a reunião, o painel mostra pausa atual, atividade simultânea nas duas trilhas e ritmo estimado do vendedor quando há transcrição suficiente. Atividade simultânea pode incluir eco ou ruído. A análise de sentimento usa o texto de falas remotas recentes e mostra o trecho que sustentou a classificação. O servidor guarda as análises e métricas em `insights.json`.
4. No resultado, abra **Guardar nota na oportunidade**. Escolha uma fala final e revise a nota antes de salvar. A nota fica vinculada à fala e à oportunidade e pode aparecer como referência em reuniões futuras.

As análises ao vivo agrupam novas falas finalizadas e usam um intervalo mínimo de 25 segundos entre solicitações, ou 40 segundos com Groq. A primeira solicitação da reunião ocorre após as primeiras falas finais.

## Protocolo da primeira versão

- A extensão abre um WebSocket para `/v1/stream` e envia `session.start` com `version: 2` e a confirmação da gravação. O servidor devolve `session.ready` com o ID. O servidor ainda recebe o fluxo somente de áudio da versão 1.
- No protocolo 2, cada mensagem binária começa com um byte que indica a mídia. O valor `1` indica áudio PCM, enviado normalmente a cada 100 ms. O bloco tem uma sequência `uint32` little-endian iniciando em zero e até 1.600 frames, cada um com `int16` little-endian do microfone seguido de `int16` da aba, a 16 kHz. Um bloco de áudio curto é permitido no fim.
- O valor `2` indica vídeo WebM/VP8. O gravador entrega dados em intervalos solicitados de 500 ms. Blocos maiores são divididos em mensagens de até 128 KiB de vídeo. O servidor reconstitui o WebM gravando os bytes na ordem em que chegam. [Especificação MediaStream Recording](https://w3c.github.io/mediacapture-record/)
- O caminho de volta envia eventos JSON de sessão, `transcript.segment`, `coaching.analysis` e `coaching.warning`. `session.progress` inclui as estimativas ao vivo. A transcrição provisória é substituível por trilha. Os trechos finais incluem `speakerId`, `startMs`, `endMs` e `text`. `session.start` aceita `opportunityId` e a extensão consulta e edita a memória pelo WebSocket `/v1/memory`.
- Em um encerramento normal, a extensão envia `session.end` depois dos blocos finais de áudio e vídeo. O servidor consolida as falas finais, fecha os arquivos e registra o estado do vídeo em `metadata.json`. Em uma queda de conexão, o servidor guarda os dados recebidos e marca a gravação como interrompida. Um WebM parcial pode exigir recuperação para reprodução. O protótipo atende uma sessão por vez, por até duas horas.

Esta configuração é para desenvolvimento local. Autenticação, TLS, autorização por empresa, acesso seguro aos arquivos e política de retenção fazem parte da etapa de piloto com servidor remoto. O diretório de gravações padrão não entra no Git.
