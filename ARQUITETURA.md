# Arquitetura da extensão Vendrix para Google Meet

A Vendrix acompanha uma reunião autorizada, exibe transcrição e orientação no Chrome e salva o resultado no servidor local. Em **Aba do Chrome**, a extensão captura a mídia e envia áudio e vídeo durante a reunião. Em **Bot Attendee**, o bot captura a reunião, o servidor recebe as legendas durante a chamada e baixa o MP4 ao final. Os dois modos usam o mesmo painel, a mesma memória comercial e o mesmo processamento de texto.

- [Componentes e configuração](#componentes-e-configuração)
- [Início da sessão](#início-da-sessão)
- [Captura pela aba do Chrome](#captura-pela-aba-do-chrome)
- [Captura pelo Bot Attendee](#captura-pelo-bot-attendee)
- [Protocolo e atualização do painel](#protocolo-e-atualização-do-painel)
- [Memória comercial e processamento de IA](#memória-comercial-e-processamento-de-ia)
- [Portal e biblioteca central](#portal-e-biblioteca-central)
- [Encerramento e arquivos](#encerramento-e-arquivos)
- [Testes e diagnóstico](#testes-e-diagnóstico)

## Componentes e configuração

```mermaid
flowchart LR
    Meet["Google Meet"] -->|"Áudio e imagem da aba"| Chrome["Extensão Chrome"]
    Meet -->|"Mídia da reunião"| Bot["Bot Attendee"]
    Chrome -->|"Controle e mídia local"| Server["Servidor Node.js local"]
    Server -->|"Eventos e respostas da memória"| Chrome
    Server <-->|"Estado, legendas e MP4"| Bot
    Server <-->|"PCM mono e transcrição"| Deepgram["Deepgram"]
    Server <-->|"Texto e resposta"| Model["Gemini, OpenAI ou Groq"]
    Server -->|"Gravações, resultados e notas"| Files["Diretório de gravações"]
```

| Componente | Responsabilidade | Código |
| --- | --- | --- |
| Extensão Manifest V3 | Declara as permissões de captura de aba, documento offscreen e painel lateral. | [manifest.json](extension/manifest.json) |
| Painel | Oferece os controles, mostra o estado da sessão, a transcrição, as evidências e o resultado. A página de autorização abre e encerra um fluxo curto para obter a permissão do microfone. | [panel.js](extension/panel.js) · [microphone.js](extension/microphone.js) |
| Service worker | Abre o painel, valida a aba do Meet, solicita o ID de captura da aba e repassa início, encerramento e navegação ao documento offscreen. | [worker.js](extension/worker.js) |
| Documento offscreen | Mantém o WebSocket da sessão e o estado da captura com o painel fechado. No modo Chrome, também mantém os fluxos de mídia, o AudioWorklet e o MediaRecorder. | [offscreen.js](extension/offscreen.js) · [pcm-worklet.js](extension/pcm-worklet.js) |
| Servidor Node.js | Valida o protocolo, reserva a sessão, distribui mídia e texto, finaliza a gravação e devolve os eventos pelo WebSocket. | [index.js](server/index.js) |
| Adaptadores de captura e transcrição | Abrem as duas trilhas do Deepgram ou controlam o bot, as legendas e o download do Attendee. | [deepgram.js](server/deepgram.js) · [attendee.js](server/attendee.js) · [attendee-session.js](server/attendee-session.js) |
| Processamento e armazenamento | Calculam sinais, entregam orientação imediata, recuperam contexto, geram o resumo e persistem os dados. | [signals.js](server/signals.js) · [seller-feedback.js](server/seller-feedback.js) · [coaching.js](server/coaching.js) · [summary.js](server/summary.js) · [models.js](server/models.js) · [recording.js](server/recording.js) · [memory.js](server/memory.js) |

Extensão e servidor rodam na mesma máquina. O projeto usa Chrome 116 ou superior e Node.js 22.14 ou superior. O servidor escuta em `127.0.0.1:8787`. As chaves ficam no `.env` do servidor, carregado por `npm start`. [Instalação e configuração](README.md#teste-local) · [package.json](package.json)

| Configuração | Efeito |
| --- | --- |
| `VENDRIX_EXTENSION_ID` | Restringe a origem dos WebSockets ao ID da extensão instalada e habilita a memória comercial. É obrigatório ao usar provedores externos. |
| `DEEPGRAM_API_KEY` | Habilita transcrição no modo **Aba do Chrome**. A configuração básica de gravação local produz WAV e WebM. |
| `ATTENDEE_API_KEY` | Habilita o modo **Bot Attendee**. `ATTENDEE_BASE_URL` e `ATTENDEE_BOT_NAME` permitem ajustar a instância e o nome do bot. |
| `VENDRIX_SELLER_NAME` | Identificação usada por clientes do protocolo que omitem `sessionMode`. A interface atual seleciona os vendedores dentro da sessão. |
| `VENDRIX_LLM_PROVIDER` e a chave correspondente | Habilitam o modelo de texto para orientação e resumo quando há transcrição. A seleção automática procura, em ordem, uma chave de Gemini, OpenAI e Groq. |
| `VENDRIX_RECORDINGS_DIR` | Define a raiz dos arquivos das sessões e do `memory.json`. O padrão é `recordings/`. |

O servidor verifica a origem `chrome-extension://` no upgrade do WebSocket. Com o ID configurado, exige correspondência exata. A instalação atual funciona em loopback, com uma gravação por vez. O plano do piloto remoto prevê WSS, autenticação, autorização por empresa e controle de acesso aos arquivos. [Validação do servidor](server/index.js) · [Plano de execução](PLANO-EXECUCAO.md)

## Início da sessão

1. A pessoa abre a Vendrix na aba da reunião, escolhe **Gravação**, **Transcrição** ou **Análise em tempo real** na home e seleciona a origem. Em Análise, pode selecionar uma oportunidade. Em todos os modos, confirma a concordância dos participantes. Em **Aba do Chrome**, também concede acesso ao microfone.
2. O painel pede ao service worker que inicie a captura. O worker compara a aba e o código da sala ativos com os dados associados à confirmação. Isso evita aplicar a confirmação a outra reunião após uma troca de aba.
3. O worker cria ou reutiliza o documento offscreen. No modo **Aba do Chrome**, entrega o identificador do fluxo da aba ao offscreen, que prepara o áudio e o vídeo. No modo **Bot Attendee**, entrega o código da sala para o pedido de entrada do bot.
4. O offscreen abre `/v1/stream` e envia `session.start`. O servidor valida a versão, a confirmação e os parâmetros. Em Análise, lê uma cópia da memória comercial. Cria o diretório identificado por um UUID e grava os metadados iniciais.
5. O servidor responde com `session.ready`. Na captura pela aba, o offscreen começa a enviar os blocos. Com o bot, o retorno inclui o estado inicial do Attendee, que pode ser a sala de espera.

A fase do painel passa de `idle` a `starting` e `recording` quando a sessão está pronta. O estado do bot complementa a fase e indica, por exemplo, **Admita o bot no Meet** ou **Bot gravando a reunião**. Encerrar pelo painel leva a `finishing` durante o processamento. O resultado salvo leva a `finished`, com o estado de gravação dentro de `result`. Falha de início ou perda da conexão pode levar a `error`. [Controles e fases](extension/panel.js) · [Estado da captura](extension/offscreen.js)

## Captura pela aba do Chrome

```mermaid
flowchart LR
    Mic["Microfone"] --> Worklet["AudioWorklet em 16 kHz"]
    TabAudio["Áudio da aba"] --> Worklet
    TabAudio --> Playback["Reprodução local"]
    Worklet -->|"PCM estéreo"| AudioQueue["Fila de áudio e controle"]
    AudioQueue --> WAV["audio.wav"]
    AudioQueue --> Signals["Pausa, sobreposição e ritmo"]
    AudioQueue -->|"Duas trilhas mono"| Deepgram["Deepgram quando configurado"]
    Deepgram -->|"Falas provisórias e finais"| Panel["Painel"]
    TabVideo["Vídeo da aba"] --> Recorder["MediaRecorder com WebM e VP8"]
    Recorder -->|"Blocos WebM"| VideoQueue["Fila de escrita de vídeo"]
    VideoQueue --> WebM["video.webm"]
```

- O AudioWorklet coloca microfone e áudio da aba no mesmo relógio, a 16 kHz. Cada frame de PCM tem duas amostras de 16 bits. A esquerda corresponde ao microfone e a direita ao áudio da aba. Um grafo de reprodução mantém o som do Meet audível. A extensão captura diretamente do microfone autorizado. O botão de mudo do Meet controla o áudio enviado pelo Meet. [Captura e reprodução](extension/offscreen.js) · [AudioWorklet](extension/pcm-worklet.js)
- O MediaRecorder grava a imagem exibida na aba, incluindo o compartilhamento de tela quando visível. Os limites solicitados são 1280 × 720 e 15 fps, com bitrate alvo de 800 kbit/s para vídeo. A imagem fica no WebM e o áudio no WAV. [Configuração do gravador](extension/offscreen.js)
- O servidor valida a sequência do áudio e salva cada bloco no WAV. Com Deepgram configurado, separa o PCM em dois fluxos mono e recebe transcrição em pt-BR. O microfone aparece como **Você**. O diarizador atribui rótulos como **Participante 1** à mistura remota. Trechos sem uma atribuição aparecem como **Voz remota**. [Recepção de mídia](server/index.js) · [Transcrição e diarização](server/deepgram.js)
- A fila de vídeo mantém os blocos WebM na ordem de chegada. O áudio segue para o transcritor enquanto há escrita de vídeo em andamento. O servidor contabiliza os dados pendentes das duas filas no limite de 4 MiB, e o offscreen usa um limite de 2 MiB para dados a enviar pelo WebSocket. Quando um limite é excedido, a captura é encerrada e o servidor tenta preservar os blocos aceitos. [Fila do servidor](server/index.js) · [Limite de envio](extension/offscreen.js)

O servidor estima pausa após 2 s de silêncio que sucede atividade, sobreposição após 300 ms de atividade simultânea e ritmo a partir das falas finais do microfone na janela recente de 90 s. Pausa e sobreposição usam a energia das trilhas e podem refletir ruído ou eco. O tempo da gravação local vem da quantidade de PCM escrita no arquivo. [Cálculo dos sinais](server/signals.js) · [Duração do WAV](server/recording.js)

## Captura pelo Bot Attendee

```mermaid
sequenceDiagram
    participant E as Extensão
    participant S as Servidor Vendrix
    participant A as API Attendee
    E->>S: session.start no modo attendee
    S->>A: Cria o bot com o UUID da sessão como chave de deduplicação
    A-->>S: ID e estado inicial do bot
    S-->>E: session.ready
    loop Enquanto a sessão está aberta
        par Consulta de estado
            S->>A: Consulta o estado do bot
            A-->>S: Estado atual
            S-->>E: attendee.state quando muda
        and Consulta de legendas durante a gravação
            S->>A: Consulta as legendas atualizadas
            A-->>S: Falas por participante
            S-->>E: transcript.segment novo ou revisado
        end
    end
    opt Encerramento solicitado pelo painel
        E->>S: session.end
    end
    S-->>E: session.finalizing
    opt Bot ainda precisa sair
        S->>A: Solicita saída e consulta o estado
    end
    par Transcrição final
        S->>A: Solicita a transcrição da sessão
        A-->>S: Legendas finais
    and Download do MP4
        S->>A: Solicita os dados da gravação
        A-->>S: URL do arquivo
        S->>A: Baixa o arquivo pelo endereço recebido
    end
    S-->>E: session.finished após salvar o resultado
```

1. O servidor monta a URL do Meet a partir do código validado e solicita ao Attendee um bot com legendas em pt-BR e gravação em MP4 no modo galeria de 720p. Solicita também a saída automática após dois minutos na sala de espera ou duas horas de execução. Em uma falha transitória com resposta incerta na criação, procura um bot que corresponda ao mesmo UUID de sessão e à mesma sala. [Cliente Attendee](server/attendee.js)
2. O servidor consulta o estado em intervalos de cerca de 3 s em condições normais. Durante a gravação, busca legendas em paralelo, com uma requisição de legendas por vez. A consulta incremental usa `updated_after` com uma sobreposição de 15 s para recuperar revisões. O ID da fala deriva do identificador do participante e do timestamp, por isso uma legenda corrigida atualiza o mesmo trecho. [Monitor da sessão](server/attendee-session.js)
3. A legenda inclui o nome fornecido pelo bot e passa pelo mesmo fluxo de orientação e memória. O tempo é relativo ao início estimado ou informado da gravação. O timestamp retornado com o MP4 pode alinhar a transcrição final ao vídeo. Os sinais acústicos do modo Chrome dependem das trilhas PCM e ficam indisponíveis nesta origem. [Normalização e finalização](server/attendee-session.js)
4. O encerramento pode vir do painel, da saída do bot ou da perda da conexão. O servidor cancela o monitor ao vivo, solicita a saída quando necessário e busca a transcrição e o MP4 em paralelo. O download é feito em fluxo para um arquivo temporário, valida o cabeçalho do MP4, aceita até 2 GiB e só publica `recording.mp4` após a conclusão. O token autoriza as chamadas à API do bot e o arquivo é baixado pelo endereço fornecido pelo Attendee. [Finalização do bot](server/attendee-session.js) · [Download e validação](server/attendee.js)

## Protocolo e atualização do painel

| Endpoint | Uso |
| --- | --- |
| `GET http://127.0.0.1:8787/healthz` | Responde `{"status":"ok"}` quando o processo está acessível. |
| `ws://127.0.0.1:8787/v1/stream` | Mantém uma sessão. Usa JSON para comandos e eventos e mensagens binárias para a mídia da aba. |
| `ws://127.0.0.1:8787/v1/memory` | Recebe um comando JSON por conexão. Envia `memory.result` ou `memory.error` e fecha a conexão. |

O controle da sessão começa com `session.start`. `sessionMode` seleciona `recording`, `transcription` ou `analysis`. `captureMode` seleciona a origem. Em Análise, `opportunityId` pode indicar a oportunidade.

```json
{"type":"session.start","version":2,"consentConfirmed":true,"captureMode":"browser","sessionMode":"recording"}
```

```json
{"type":"session.start","version":2,"consentConfirmed":true,"captureMode":"attendee","sessionMode":"analysis","meetingPath":"/abc-defg-hij"}
```

| Primeiro byte na versão 2 | Conteúdo restante |
| --- | --- |
| `1` | Sequência `uint32` little-endian começando em zero, seguida de até 1.600 frames PCM. Cada frame tem microfone `int16` little-endian seguido de áudio da aba `int16` little-endian. Um bloco completo representa 100 ms e o bloco final pode ser menor. |
| `2` | Até 128 KiB de bytes WebM. O offscreen solicita entregas do MediaRecorder a cada 500 ms e divide blocos maiores em mensagens. |

O servidor também aceita clientes de áudio na versão 1, cujo binário começa diretamente pela sequência. O modo Attendee usa a versão 2 e troca eventos e comandos em JSON. No encerramento manual, o offscreen envia `{"type":"session.end","reason":"manual"}`. [Constantes compartilhadas](extension/protocol.js) · [Validação de pacotes](server/index.js)

| Evento do servidor | Efeito na interface |
| --- | --- |
| `session.ready` | Informa o ID, o modo, a origem, a disponibilidade da transcrição e, em Análise, a lista inicial de participantes. |
| `session.participants` | Atualiza a lista de pessoas identificadas e seus papéis. `session.participantRole` é o comando do painel para alterar um papel. |
| `attendee.state` | Atualiza admissão, gravação e saída do bot. |
| `session.progress` | Atualiza duração e, no modo Chrome, as estimativas acústicas. |
| `transcript.segment` | Adiciona ou revisa uma fala. O último provisório é substituível por trilha e os finais são atualizados por ID. |
| `coaching.analysis` e `coaching.warning` | Mostram correção, afirmação ou sentimento expresso com evidências, ou um aviso do provedor. `source` registra se a orientação veio da regra local ou do modelo. |
| `session.finalizing`, `session.finished`, `session.warning` e `session.error` | Indicam processamento final do Attendee, resultado ou problemas da sessão. No modo Chrome, o painel entra em processamento ao enviar a parada. |

Um evento de fala final no modo Chrome pode conter a seguinte estrutura.

```json
{
  "type": "transcript.segment",
  "segment": {
    "id": "meet-4",
    "track": "meet",
    "speakerId": "remote-0",
    "startMs": 12300,
    "endMs": 14700,
    "text": "O prazo de homologação nos preocupa.",
    "final": true
  }
}
```

O offscreen repassa eventos às visualizações e oferece um snapshot quando o painel é reaberto. A interface limita o histórico exibido a 100 trechos finais e mantém os provisórios por trilha. Ela agrupa mudanças por quadro, reaproveita as linhas da transcrição e atualiza os medidores separadamente. O painel lateral, a janela destacada e o modo flutuante, quando disponível, observam a mesma sessão. A gravação continua ao fechar a visualização. [Estado e snapshot](extension/offscreen.js) · [Painel](extension/panel.js) · [Renderização da transcrição](extension/transcript-panel.js)

## Memória comercial e processamento de IA

```mermaid
flowchart LR
    Memory["Playbook, oportunidade e notas revisadas"] -->|"Cópia no início da sessão"| Context["Consulta por termos nas falas recentes"]
    Speech["Falas finais"] --> Roles["Papéis da sessão"]
    Roles --> Context
    Roles --> Immediate["Orientação imediata com evidência"]
    Context -->|"Texto, contexto e IDs das evidências"| Live["Modelo de orientação ao vivo"]
    Live -->|"JSON"| Check["Validação das evidências pelo servidor"]
    Check -->|"Sugestão e sentimento expresso"| Panel["Painel"]
    Check --> Insights["insights.json"]
    Immediate -->|"Correção ou afirmação"| Panel
    Immediate --> Insights
    Roles -->|"Falas selecionadas"| Summary["Modelo de resumo"]
    Summary --> Markdown["summary.md"]
    Speech --> Review["Revisão humana de uma nota"]
    Review -->|"Vínculo com oportunidade, sessão e fala"| Memory
```

1. **Antes da chamada**, o painel usa `memory.list`, `memory.get`, `memory.saveOpportunity` e `memory.savePlaybook` para cadastrar ou selecionar contexto. O servidor salva a memória em `memory.json`. Ao iniciar, carrega o playbook, o contexto da oportunidade selecionada e até 30 notas recentes dessa oportunidade. [Painel de memória](extension/memory-panel.js) · [Armazenamento e recuperação](server/memory.js)
2. **Durante a chamada**, o painel permite atribuir os papéis de vendedor, cliente, equipe de apoio e ignorado a cada voz identificada. Somente os vendedores são destinatários. O caminho imediato compara uma pergunta de esclarecimento ou uma mudança de assunto do vendedor com a questão anterior do cliente. [Papéis por participante](server/participants.js) · [Regras imediatas](server/seller-feedback.js)
3. **Em paralelo**, o modelo recebe até nove falas recentes dos papéis selecionados em uma janela de 90 s e recupera fontes da memória. As chamadas são agrupadas, com intervalo mínimo de 25 s ou 40 s com Groq. Com vários vendedores, o servidor exige uma fala do destinatário para publicar a orientação. O painel identifica o destinatário e mantém a orientação mais recente enquanto o sentimento expresso é atualizado. As análises publicadas são preservadas em `insights.json`. [Composição e validação](server/coaching.js) · [Exibição de referências](extension/coaching-panel.js)
4. **Após o encerramento**, o servidor ordena as falas e usa os papéis selecionados para montar a entrada do resumo. O modelo organiza decisões, objeções e próximos passos. Quando a entrada excede o orçamento do provedor, usa uma amostra de trechos distribuídos ao longo da reunião e identifica essa condição no resumo. O conteúdo final fica em `summary.md`. [Geração do resumo](server/summary.js) · [Seleção de provedor](server/models.js)
5. **Após revisar a fala**, a pessoa pode salvar uma nota pelo painel. `memory.saveNote` valida a oportunidade, o ID da sessão e o trecho final no arquivo salvo. A nota fica disponível para recuperação nas reuniões seguintes da mesma oportunidade. [Vínculo e persistência da nota](server/memory.js)

### Desenvolvimento do vendedor

O canal `/v1/memory` atende o cadastro e a revisão com `seller.list`, `seller.create`, `seller.get`, `seller.review` e `seller.focus`. O servidor usa a mesma origem autorizada da memória comercial e persiste por perfil em `seller-coaching.json`. `session.start` recebe opcionalmente `sellerId` e `meetingProfile`. `session.participantSeller` vincula uma voz com papel de vendedor ao perfil da instalação. O painel recebe o vínculo em `session.participants`. [Persistência](server/seller-store.js) · [Controles da sessão](server/index.js)

`session.development` atualiza o tipo da reunião e o cartão de prática a partir de falas finais. `session.meetingProfile` corrige a seleção. `session.developmentShown` registra que um painel renderizou o cartão, com horário no servidor. Uma resposta posterior à exibição é registrada como observação. A avaliação da habilidade usa a fala e o papel do vendedor. [Motor de desenvolvimento](server/development.js) · [Painel](extension/development-panel.js)

O encerramento recalcula os casos com as legendas finais e escreve evidências e exibições em `insights.json`. Somente observações confirmadas entram na contagem por habilidade, contexto e versão. Os perfis identificam pessoas dentro da instalação local. A autenticação por vendedor e empresa integra o plano da versão compartilhada. [Área pessoal e revisão](extension/seller-panel.js) · [Plano técnico](PLANO-EXECUCAO.md#guardar-o-aprendizado-do-vendedor)

## Portal e biblioteca central

```mermaid
flowchart LR
    Portal["Portal de reuniões e materiais"] --> Node["Servidor Vendrix"]
    Ext["Extensão Chrome"] --> Node
    Node --> Sessions["Mídia, transcrições e resumos salvos"]
    Node --> Library["Serviço da biblioteca"]
    Files["PDF · PPTX · DOCX · XLSX"] --> Portal
    Library --> Extract["Docling · extração, OCR e estrutura"]
    Extract --> Embed["HybridChunker e BGE-M3"]
    Embed --> Index["PostgreSQL com pgvector"]
    Index --> Library
    Library -->|"Trechos com fonte e versão"| Node
```

**Portal.** `/portal/` é servido no mesmo processo local. `/api/meetings` lista sessões e `/api/meetings/{id}` abre o registro. A mídia aceita intervalos de bytes para buscar o minuto. `portal.json` guarda edições do título e do resumo sem alterar a transcrição nem o artefato original. Os arquivos são servidos da pasta da sessão com nomes conhecidos. [API do portal](server/portal.js) · [Interface](portal/index.html)

**Ingestão.** O servidor valida o escopo e o formato e envia o original ao serviço da biblioteca. PostgreSQL guarda originais, versões e a fila. O worker usa Docling com OCR Tesseract para PDF e preserva a estrutura disponível nos documentos nativos. O segmentador HybridChunker usa o tokenizador do BGE-M3. A publicação dos trechos e do estado indexado ocorre em uma transação. Uma falha na extração deixa a versão anterior disponível. [Extração e OCR](rag/ingest.py) · [Fila e versões](rag/store.py) · [Documentação do Docling](https://docling-project.github.io/docling/concepts/chunking/)

**Recuperação.** O BGE-M3 gera vetores densos de 1024 dimensões. A consulta filtra versões prontas e escolhe a vigente de cada material no escopo comum e na oportunidade selecionada. Em seguida, ordena por similaridade de cosseno. Cada trecho preserva o arquivo, a versão e a localização fornecida pelo conversor. O portal abre o original e usa a página indicada quando a fonte é PDF. [Consulta semântica](rag/store.py) · [BGE-M3](https://huggingface.co/BAAI/bge-m3) · [pgvector](https://github.com/pgvector/pgvector)

**Durante a reunião.** Uma pergunta final do cliente aciona a consulta. `session.material` mostra o trecho da biblioteca com a fala que abriu a busca. O painel remove a referência quando a pergunta é revisada, substituída ou perde a janela de relevância. A análise contextual pode receber esses mesmos trechos quando há um provedor de IA configurado. O resultado arquiva os materiais apresentados cuja fala de referência continua válida. [Recuperação ao vivo](server/live-library.js) · [Contexto do modelo](server/coaching.js)

**Instalação.** A biblioteca roda em um serviço local com PostgreSQL em volume privado. O portal e a extensão usam a instalação como perímetro de acesso. A versão compartilhada prevê contas e autorização por empresa, vendedor e oportunidade. [Configuração local](README.md#portal-e-biblioteca-comercial)

## Encerramento e arquivos

No modo **Aba do Chrome**, ao encerrar manualmente, o offscreen pede ao AudioWorklet e ao MediaRecorder os últimos blocos antes de enviar `session.end`. O servidor termina as escritas de vídeo e atualiza o cabeçalho do WAV. Em paralelo, solicita as últimas falas do Deepgram quando habilitado. No modo **Bot Attendee**, recupera as legendas restantes e o MP4 conforme o fluxo do bot.

O servidor salva a mídia e os metadados para cada modo. Transcrição e Análise salvam os trechos finais em `transcript.json`. Análise também salva `insights.json` e gera o resumo quando há modelo e falas elegíveis. Em seguida, envia `session.finished`, fecha o WebSocket e libera a vaga para a próxima sessão. [Finalização e eventos](server/index.js)

```text
recordings/
  memory.json
  <sessionId>/
    metadata.json
    transcript.json
    insights.json
    summary.md
    audio.wav
    video.webm
    recording.mp4
```

| Arquivo | Quando é gravado e o que contém |
| --- | --- |
| `memory.json` | Memória compartilhada das sessões desta instalação quando configurada, com playbook, oportunidades e notas revisadas. |
| `metadata.json` | ID, modo, situação, motivo de encerramento, duração, arquivos disponíveis e falhas por trilha ou artefato. Inclui os papéis em Análise e o estado do bot quando disponível. |
| `transcript.json` | Estado da transcrição e trechos finais ordenados por tempo quando o modo usa transcrição. |
| `insights.json` | Oportunidade, provedor de orientação, análises com evidências e sinais acústicos quando disponíveis. |
| `summary.md` | Resumo textual após uma geração bem-sucedida. |
| `audio.wav` e `video.webm` | Áudio estéreo e vídeo em arquivos separados no modo **Aba do Chrome**. O WebM é criado quando o servidor recebe vídeo válido. |
| `recording.mp4` | Áudio e vídeo juntos no modo **Bot Attendee**, quando o download é concluído. |

A pasta de cada sessão reúne os arquivos aplicáveis ao modo e ao resultado. A gravação local escreve áudio e vídeo à medida que recebe os blocos. Os artefatos de texto e o `memory.json` são gravados em arquivos temporários e depois renomeados para o destino final. [Gravações](server/recording.js) · [Memória](server/memory.js)

`status`, `transcription`, `videoStatus` e `summaryStatus` descrevem resultados independentes. No Chrome, uma parada manual bem-sucedida resulta em `completed`, com o vídeo avaliado em `videoStatus`. No Attendee, `completed` exige que o bot chegue a `ended` e que o servidor salve o MP4 após o término manual ou natural. Em uma desconexão, os arquivos recebidos podem ser preservados com `status: interrupted` e `reason: connection-lost`. Uma falha de IA aparece como `summaryStatus: failed` depois de a mídia e a transcrição terem sido salvas. [Estados do resultado](server/index.js)

## Testes e diagnóstico

### Testes automatizados

Na raiz de `Vendrix/Extensao`, execute a suíte. Ela sobe servidores efêmeros, usa diretórios temporários e simula mídia e provedores.

```bash
npm ci
npm test
```

Para isolar os testes que exercitam o paralelismo do vídeo e do Attendee, filtre pelo nome dos casos.

```bash
node --test --test-name-pattern='video write is blocked|Attendee ending during a caption request' test/stream.test.js
```

| Cenário | Entrada ou ação do teste | Resultado esperado |
| --- | --- | --- |
| PCM e transcrição | Enviar 100 ms de áudio estéreo e um bloco final de 20 ms com amostras distintas por canal. | WAV com 120 ms, microfone e aba identificáveis nos canais corretos, falas finais ordenadas e resumo simulado. [Teste de gravação](test/stream.test.js) |
| Fila de vídeo | Reter uma escrita de WebM enquanto chega um bloco PCM. | O transcritor recebe o áudio e publica a fala antes de liberar a escrita do vídeo. Depois, o WebM é salvo. [Teste de paralelismo](test/stream.test.js) |
| Lacuna ou desconexão | Enviar os blocos de sequência 0 e 2, ou fechar a conexão durante uma gravação. | O servidor preserva os blocos válidos e registra `protocol-error` ou `connection-lost`, conforme o cenário. [Testes de interrupção](test/stream.test.js) |
| Legenda e MP4 do Attendee | Reter a resposta de legendas ao vivo enquanto o bot termina, depois atrasar a transcrição final. | O servidor detecta o fim, começa o download e publica a última fala antes de o MP4 terminar de baixar. [Teste de finalização](test/stream.test.js) |
| Orientação imediata | Atrasar a resposta do modelo e entregar falas finais com uma questão explícita, seguidas de mudança de assunto ou pergunta de esclarecimento. | O painel recebe a correção ou afirmação com as falas de referência. Uma resposta posterior do modelo com evidência mais antiga pode atualizar o sentimento expresso. [Teste dos insights](test/stream.test.js) |
| Memória entre reuniões | Guardar uma nota em uma fala final e iniciar outra sessão da mesma oportunidade. | A nota aparece como fonte em uma orientação e as fontes de outra oportunidade ficam fora da consulta. [Teste de memória](test/stream.test.js) |
| Provedor de IA | Simular resposta HTTP 429 com mais de uma chave configurada. | O erro fica associado ao provedor selecionado e as demais chaves ficam fora da chamada. [Testes de modelos](test/models.test.js) |

### Roteiro no Chrome

1. Rode `npm start` em um terminal. Em outro, verifique `curl -fsS http://127.0.0.1:8787/healthz`. Carregue a pasta `extension/` em `chrome://extensions` no modo desenvolvedor.
2. Em uma reunião de teste autorizada, escolha **Gravação** e a origem **Aba do Chrome**. Alterne uma fala do microfone e outra de um convidado, compartilhe a tela por alguns segundos e encerre. Confira os níveis durante a reunião e reproduza o WAV e o WebM.
3. Com o Attendee configurado, escolha **Transcrição** e a origem **Bot Attendee**. Quando houver sala de espera, admita o bot no Meet. Confira os nomes nas legendas, encerre e confirme a saída do bot e a reprodução do MP4.
4. Durante outra sessão, destaque o painel e reabra ou alterne a visualização. Verifique se o estado e as falas recentes acompanham a reunião. Em uma rodada de interrupção, navegue para outro código do Meet e confira o motivo `tab-changed` e os arquivos preservados.
5. Em **Análise em tempo real**, atribua dois vendedores, um cliente e um integrante da equipe. Confira o destinatário e compare as referências com as falas. Guarde uma nota revisada e confira a mesma oportunidade na próxima sessão. [Roteiro completo de integração](FLUXO-INTEGRACAO-E-TESTES.md)

Para inspecionar os estados e a contagem de falas de uma gravação salva, troque `ID_DA_SESSAO` pelo ID exibido no painel. Ajuste a raiz do caminho se configurou `VENDRIX_RECORDINGS_DIR`.

```bash
node --input-type=module - ./recordings/ID_DA_SESSAO <<'NODE'
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const directory = process.argv[2];
const readJson = async (name) => JSON.parse(await readFile(join(directory, name), 'utf8'));
const metadata = await readJson('metadata.json');
const transcript = metadata.artifacts?.transcript ? await readJson(metadata.artifacts.transcript) : { segments: [] };

console.log({
  modo: metadata.captureMode,
  estado: metadata.status,
  motivo: metadata.reason,
  duracaoMs: metadata.durationMs,
  transcricao: metadata.transcription,
  falasFinais: transcript.segments.length,
  video: metadata.videoStatus,
  resumo: metadata.summaryStatus,
  arquivos: metadata.artifacts,
});
NODE
```

| Sintoma | Onde verificar |
| --- | --- |
| Painel conecta e cai na abertura | Confirme `/healthz`, compare o ID em `chrome://extensions` com o `.env` e verifique se outra sessão ainda está em processamento. |
| Captura da aba bloqueada | Abra a Vendrix pelo ícone com a aba da reunião ativa e confira a permissão do microfone. |
| Bot aguardando ou MP4 pendente | Confira admissão e estado no painel. Use o ID do bot e os campos `trackFailures` e `videoStatus` em `metadata.json` para localizar a etapa. |
| Gravação salva com transcrição parcial ou resumo indisponível | Consulte os avisos do painel e compare `transcription` e `summaryStatus`. Verifique a configuração e a cota do provedor da etapa afetada. |
| Nota ausente ou vinculada à oportunidade errada | Confira `opportunity` em `metadata.json` e procure o trecho final pelo ID em `transcript.json`. |

Cronometre separadamente o tempo da fala até a legenda final e o tempo da legenda final até a orientação no painel. O segundo intervalo isola o processamento da Vendrix. Registre também o tempo até o resultado da sessão e, no Attendee, até o MP4 estar disponível. Anote o modo, o ID da sessão e o estado dos provedores para comparar rodadas equivalentes.
