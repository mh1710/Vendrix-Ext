# Vendrix para Google Meet

Extensão Chrome e servidor local para gravar reuniões do Google Meet e mostrar transcrição e orientação no painel. Em **Aba do Chrome**, a extensão transmite microfone, áudio da aba e vídeo da aba, e o servidor salva WAV e WebM. Em **Bot Attendee**, o servidor recebe falas identificadas por participante durante a reunião e salva o MP4 com áudio e vídeo após o encerramento. As sugestões e o resumo usam Gemini, GPT da OpenAI ou Groq. [Arquitetura da extensão](ARQUITETURA.md) · [Plano de execução](PLANO-EXECUCAO.md)

## Modos da Vendrix

| Modo | Entrega |
| --- | --- |
| **Gravação** | Salva áudio e vídeo. |
| **Transcrição** | Salva a mídia e mostra e arquiva as falas em texto. |
| **Análise em tempo real** | Salva a mídia e a transcrição e apresenta correções e afirmações direcionadas aos vendedores. |

Em cada modo, escolha **Aba do Chrome** ou **Bot Attendee** como origem. Transcrição e Análise pela aba usam Deepgram. Gravação pelo Attendee usa a opção de captura com transcrição desativada. [Configuração do Attendee](https://docs.attendee.dev/guides/transcription#disabling-transcription)

Em **Análise em tempo real**, abra **Papéis na reunião**. As pessoas aparecem conforme as vozes são identificadas. Marque um ou mais **Vendedores** para receber insights, **Clientes** para as falas a acompanhar e **Equipe de apoio** para contribuições que entram no contexto da venda. **Ignorar** exclui a voz dos próximos insights e do resumo. A gravação e a transcrição da sessão preservam todas as falas. Os papéis pertencem à sessão e ficam em `metadata.json`.

Na **Aba do Chrome**, **Você** começa como vendedor e as vozes remotas identificadas aparecem como **Participante 1**, **Participante 2** e assim por diante. No **Bot Attendee**, atribua os papéis aos nomes das legendas.

## Teste local

1. Use Node.js 22.14 ou superior e Chrome 116 ou superior. No diretório `Vendrix/Extensao`, rode `npm ci` e `npm start`.
2. No Chrome da mesma máquina, abra `chrome://extensions`, ligue **Modo do desenvolvedor** e use **Carregar sem compactação** para selecionar `Vendrix/Extensao/extension`. Se já carregou a versão anterior, recarregue a extensão e reinicie o servidor com o código atual.
3. Entre em uma reunião de teste numa aba com URL `https://meet.google.com/abc-defg-hij`. Fixe a Vendrix na barra do Chrome e clique no ícone com a aba da reunião ativa.
4. Na home, escolha **Gravação** e a origem **Aba do Chrome**. Na primeira sessão, clique em **Autorizar microfone**, permita o acesso e volte à aba do Meet. Use o mesmo dispositivo de entrada padrão do sistema no Meet. Use fones de ouvido para reduzir o retorno de vozes remotas no microfone.
5. Com a concordância dos participantes, marque a confirmação e clique em **Iniciar gravação**. Verifique os níveis das duas trilhas no painel. Use **Encerrar sessão** antes de sair do Meet, ou feche a aba para interromper. O mudo do Meet afeta apenas o Meet. A captura da Vendrix usa o microfone diretamente.
6. Abra `recordings/<id-da-sessão>/` no servidor. Em **Gravação**, confira `audio.wav`, `video.webm` e `metadata.json`. No WAV, o canal esquerdo é o microfone e o direito é o áudio da aba. O WebM contém apenas a imagem renderizada na aba do Meet, incluindo o compartilhamento de tela quando estiver visível. O áudio tem seu próprio arquivo. A captura usa os limites de 720p e 15 fps e um bitrate alvo de 800 kbit/s para vídeo.

Sem chaves, o modo **Aba do Chrome** grava no servidor local. O servidor escuta em `127.0.0.1:8787`. O comando `npm test` verifica o protocolo e a persistência com mídia, IA e API do Attendee simuladas.

A captura foi testada no Chrome for Testing com microfone sintético e uma aba de teste. O WAV continha sinal nas duas trilhas, o WebM reproduziu a imagem da aba a 1280 × 720 e o painel recebeu o resultado simulado. Navegar para outro código de reunião encerrou a captura e preservou os dados já recebidos. A validação com participantes reais e chaves de provedores está prevista no plano.

Duas sessões simuladas no Chrome também verificaram o cadastro do playbook, a sugestão com referências no modo flutuante e a recuperação de uma nota revisada na sessão seguinte.

## Piloto com Bot Attendee

1. Cadastre uma chave no projeto do Attendee, em **Settings → API Keys**, e configure o `.env` do servidor. O ID é o da extensão carregada em `chrome://extensions`.

   ```dotenv
   VENDRIX_EXTENSION_ID=<id da extensão>
   ATTENDEE_API_KEY=<chave da API Attendee>
   # ATTENDEE_BASE_URL=https://app.attendee.dev
   # ATTENDEE_BOT_NAME="Vendrix (gravação)"
   ```

2. Reinicie o servidor e recarregue a extensão. Entre em uma reunião autorizada do Meet e abra o painel da Vendrix. Escolha um modo na home e selecione **Bot Attendee** em **Origem da gravação**. Confirme a concordância dos participantes com o processamento pelo Attendee e clique em **Enviar bot para a reunião**.
3. Admita o bot se o Meet pedir. Em **Transcrição** e **Análise em tempo real**, as legendas em pt-BR chegam com os nomes disponíveis. Em Análise, selecione os papéis para direcionar as orientações. [Transcrição do Attendee](https://docs.attendee.dev/guides/transcription)
4. Use **Encerrar sessão** ou encerre a reunião. Aguarde o processamento e veja o resultado em `recordings/<id-da-sessão>/`. A pasta reúne `recording.mp4` quando disponível e `metadata.json` com o ID e o estado do bot. Transcrição e Análise acrescentam `transcript.json`. Análise acrescenta `insights.json` e `summary.md` quando houver resumo. Se um artefato estiver indisponível, a sessão registra a falha e preserva o material obtido. [Gravação do Attendee](https://docs.attendee.dev/api-reference/tag/bots/get/api/v1/bots/object_id/recording)

O servidor consulta o estado do bot em intervalos de três segundos em condições normais. Com transcrição ativa, busca as legendas em paralelo e, no encerramento, baixa o MP4 enquanto solicita a transcrição final. A chave fica no servidor e o modo funciona sem túnel público ou permissões de microfone no Chrome. `ATTENDEE_BASE_URL` pode apontar para uma instalação própria. Para essa instalação, o link de download deve ser HTTPS ou, em desenvolvimento com API HTTP, usar o mesmo hostname da API. [API de bots](https://docs.attendee.dev/api-reference/tag/bots) · [Licença do Attendee](https://github.com/attendee-labs/attendee/blob/main/LICENSE)

O botão **Retirar bot** interrompe uma tentativa em andamento. Fechar a aba do Meet ou perder a conexão com a Vendrix faz o servidor solicitar a saída do bot. O bot tem limite configurado de dois minutos na sala de espera e duas horas de execução. O download aceita arquivos de até 2 GB.

No Chrome, a API simulada permitiu verificar sala de espera, três nomes na transcrição do painel flutuante, revisão de legenda, orientação ao vivo e reprodução do MP4 salvo. A validação em uma reunião real deve medir cobertura das legendas, latência, qualidade do vídeo e admissão de convidados nas configurações de Meet usadas pela equipe.

## Painel flutuante

Use **Destacar painel** para abrir o copiloto em uma janela independente do Chrome. Você pode navegar em outras abas enquanto os eventos da sessão chegam nessa janela. Use **Manter no topo** na janela destacada para abrir o modo flutuante do Chrome, que permanece por cima enquanto a janela de origem estiver aberta. Fechar o painel ou a janela flutuante apenas fecha a visualização. Para parar a captura, use **Encerrar sessão** ou feche a aba do Meet. [Document Picture-in-Picture](https://developer.chrome.com/docs/web-platform/document-picture-in-picture)

O painel agrupa atualizações das falas por quadro de tela e reaproveita as linhas da transcrição. Os medidores recebem atualizações independentes dos controles.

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

Na origem **Aba do Chrome**, quando a transcrição está ativa, o Deepgram recebe as duas trilhas mono de áudio e o vídeo é gravado diretamente no servidor Vendrix. Em **Análise em tempo real**, o provedor de IA recebe falas de vendedores, clientes e equipe de apoio, além do contexto da oportunidade e do playbook. Informe aos participantes quais dados são processados e use sessões de teste autorizadas. [Deepgram Streaming](https://developers.deepgram.com/reference/speech-to-text/listen-streaming)

O painel rotula o microfone como **Você** e as vozes remotas como **Participante 1**, **Participante 2** e assim por diante. O áudio remoto capturado pelo Chrome é uma mistura, então a separação de falas sobrepostas depende da qualidade do diarizador. Trechos sem uma atribuição recebem **Voz remota**. Rótulos são válidos apenas dentro da sessão e não representam a identidade da pessoa. [Captura de áudio no Chrome](https://developer.chrome.com/docs/extensions/how-to/web-platform/screen-capture) · [Diarização no Deepgram](https://developers.deepgram.com/docs/diarization/)

## Memória e orientação durante a reunião

1. Na home, escolha **Análise em tempo real** e abra **Memória comercial** antes de iniciar. Cadastre ou selecione uma oportunidade, salve o contexto do cliente e acrescente material no **Playbook de vendas**. A memória usa o ID configurado da extensão e grava em `recordings/memory.json` por padrão.
2. Comece a reunião. A sessão usa o contexto da oportunidade selecionada no início. A busca por termos recupera notas revisadas e trechos pertinentes do playbook com base nas falas recentes. Os insights aparecem em **Orientação ao vivo** como **Correção** ou **Afirmação**, com **Referências** e a opção **Dispensar**.
3. Durante a reunião, o painel mostra pausa atual, atividade simultânea e ritmo estimado no modo **Aba do Chrome**, quando há dados suficientes. Atividade simultânea pode incluir eco ou ruído. A análise de sentimento usa o texto das falas recentes e mostra o trecho que sustentou a classificação. O servidor guarda as análises e métricas disponíveis em `insights.json`.
4. No resultado, abra **Guardar nota na oportunidade**. Escolha uma fala final e revise a nota antes de salvar. A nota fica vinculada à fala e à oportunidade e pode aparecer como referência em reuniões futuras.

O servidor pode entregar orientação imediata ao reconhecer, nos trechos finais, uma pergunta do vendedor que esclarece uma questão de prazo, orçamento ou decisão. Se o vendedor muda de assunto diante de uma dessas questões em aberto, o painel pode sugerir retomá-la. O insight inclui o nome do vendedor a quem se dirige.

As análises de contexto enviadas à IA agrupam falas finalizadas e preservam o intervalo mínimo de 25 segundos entre solicitações, ou 40 segundos com Groq. O tempo da fala até o insight inclui a entrega da transcrição pelo provedor. [Fluxo dos insights](ARQUITETURA.md#memória-comercial-e-processamento-de-ia)

## Portal e biblioteca comercial

Com `npm start`, abra **Portal** na extensão ou acesse [o portal local](http://127.0.0.1:8787/portal/). Abra uma reunião para ver a gravação, buscar na transcrição e revisar título e resumo. Os botões ao lado das falas levam a mídia ao minuto indicado. O resumo revisado é salvo em `portal.json` no diretório de gravações e o original fica disponível para baixar.

Para ativar a biblioteca nesta mesma máquina, inicie os serviços com `docker compose up -d --build` no diretório `Vendrix/Extensao`. Configure `VENDRIX_RAG_URL=http://127.0.0.1:8788` no `.env` do servidor Node e reinicie `npm start`. O serviço usa PostgreSQL com pgvector e carrega os modelos de extração e embeddings na primeira indexação. Os documentos e os modelos ficam em volumes locais. [Composição dos serviços](compose.yaml)

Em **Biblioteca comercial**, envie PDF, PPTX, DOCX ou XLSX de até 32 MiB e escolha a biblioteca comum ou uma oportunidade. O portal mostra o progresso. **Nova versão** publica o arquivo atualizado depois da indexação. A busca retorna os trechos com a versão e a localização. Ao vivo, uma pergunta do cliente identificado pode exibir **Material para a pergunta atual** no painel, com acesso à fonte. [Fluxo de processamento](ARQUITETURA.md#portal-e-biblioteca-central)

### Meu desenvolvimento

1. Em **Análise em tempo real**, abra **Meu desenvolvimento**, crie um perfil e selecione-o. O Chrome vincula o microfone ao perfil escolhido. No Attendee, use **Papéis na reunião** para atribuir o papel e vincular o perfil de cada vendedor. Atribua o papel **Cliente** à pessoa cuja fala abre a oportunidade de agir.
2. Use **Detecção automática** ou selecione o tipo de reunião. Em modo automático, uma fala que declara o objetivo pode atualizar o tipo durante a conversa. O painel abre a fala usada. Você pode corrigir a escolha na sessão.
3. Em um diagnóstico, a Vendrix observa se o vendedor perguntou quando retomar uma validação interna ou se explorou o tempo e a frequência do retrabalho. No pós-call, reveja as falas em **Meu desenvolvimento**. Confirme, descarte ou corrija a autoria. Use **Praticar** em um ponto de atenção confirmado para receber um lembrete numa conversa compatível. A nova pergunta pode gerar um reforço com sua própria evidência.

A instalação guarda os perfis e as revisões em `recordings/seller-coaching.json` e arquiva as evidências finais em `insights.json`. A área pessoal mostra quantas chances confirmadas foram observadas e quantas tiveram a habilidade demonstrada. O histórico de cada perfil permanece disponível entre oportunidades e reinícios do servidor. [Critérios de validação](GUIA-VALIDACAO.md#casos-de-desenvolvimento-do-vendedor)

## Protocolo da primeira versão

- A extensão abre um WebSocket para `/v1/stream` e envia `session.start` com `version: 2`, a confirmação da gravação e `sessionMode` com `recording`, `transcription` ou `analysis`. O servidor devolve `session.ready` com o ID. O servidor ainda recebe o fluxo somente de áudio da versão 1.
- No protocolo 2, cada mensagem binária começa com um byte que indica a mídia. O valor `1` indica áudio PCM, enviado normalmente a cada 100 ms. O bloco tem uma sequência `uint32` little-endian iniciando em zero e até 1.600 frames, cada um com `int16` little-endian do microfone seguido de `int16` da aba, a 16 kHz. Um bloco de áudio curto é permitido no fim.
- O valor `2` indica vídeo WebM/VP8. O gravador entrega dados em intervalos solicitados de 500 ms. Blocos maiores são divididos em mensagens de até 128 KiB de vídeo. O servidor reconstitui o WebM gravando os bytes na ordem em que chegam. [Especificação MediaStream Recording](https://w3c.github.io/mediacapture-record/)
- O servidor grava o WebM em uma fila independente do áudio, com um limite compartilhado para os dados pendentes. As duas filas terminam de gravar os blocos aceitos antes de consolidar os arquivos.
- O caminho de volta envia eventos JSON de sessão, `transcript.segment`, `coaching.analysis` e `coaching.warning`. `session.progress` inclui as estimativas ao vivo. A transcrição provisória é substituível por trilha. Os trechos finais incluem `speakerId`, `startMs`, `endMs` e `text`. `session.start` aceita `opportunityId` e a extensão consulta e edita a memória pelo WebSocket `/v1/memory`.
- Em Análise, `session.participants` sincroniza os papéis entre painéis. Para alterar um papel, a extensão envia `session.participantRole` com `speakerId` e `role`.
- Em **Aba do Chrome**, a extensão envia `session.end` depois dos blocos finais de áudio e vídeo. O servidor consolida as falas finais, fecha os arquivos e registra o estado do vídeo em `metadata.json`. Em uma queda de conexão, o servidor guarda os dados recebidos e marca a gravação como interrompida. Um WebM parcial pode exigir recuperação para reprodução.
- Em **Bot Attendee**, o início usa `captureMode: "attendee"` e `meetingPath` com o código da sala do Meet. A extensão recebe `attendee.state` e `transcript.segment` com `speakerName`. Revisões do mesmo trecho reaproveitam o ID. O servidor finaliza quando o bot termina ou quando recebe `session.end`. O protótipo atende uma sessão por vez, por até duas horas.

Esta configuração é para desenvolvimento local. Autenticação, TLS, autorização por empresa, acesso seguro aos arquivos e política de retenção fazem parte da etapa de piloto com servidor remoto. O diretório de gravações padrão não entra no Git.
