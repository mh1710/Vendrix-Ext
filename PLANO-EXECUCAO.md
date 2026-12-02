# Plano de execução da Vendrix para Google Meet

A Vendrix deve preparar o vendedor com o histórico da oportunidade, acompanhar uma reunião autorizada e oferecer orientação com base no que foi dito. Ao encerrar, a sessão deve reunir vídeo da aba, áudio em duas trilhas, transcrição com rótulos de falante e resumo com decisões, objeções e próximos passos.

## Arquitetura escolhida

```mermaid
flowchart LR
  MIC[Microfone do vendedor] --> EXT[Extensão Chrome]
  MEET[Áudio da aba do Meet] --> EXT
  VIDEO[Vídeo da aba do Meet] --> EXT
  EXT -->|PCM em duas trilhas| SRV[Servidor Vendrix]
  EXT -->|Vídeo WebM| SRV
  SRV -->|Eventos em tempo real| EXT
  SRV --> WAV[Gravação em duas trilhas]
  SRV --> WEBM[Gravação do vídeo da aba]
  SRV --> STT[Transcrição e diarização]
  STT --> POST[Transcrição final e resumo]
  RAG[Memória comercial antes da call] -.-> LIVE[Copiloto com evidências]
  STT -.-> LIVE
  LIVE -.-> EXT
```

O MVP usa Chrome com Manifest V3, um documento offscreen e um painel lateral. O servidor Node usa um WebSocket bidirecional para receber os três canais e devolver eventos. As trilhas de áudio compartilham o mesmo relógio e são armazenadas em WAV estéreo. O vídeo é transmitido e salvo em WebM separado, na mesma sessão. A imagem corresponde à aba do Meet, incluindo o compartilhamento de tela quando estiver visível. [Guia de captura no Chrome](https://developer.chrome.com/docs/extensions/how-to/web-platform/screen-capture)

As duas trilhas PCM de 16 bits a 16 kHz enviam cerca de 0,51 Mbit/s e ocupam cerca de 230 MB por hora, sem contar cabeçalhos. A 800 kbit/s, o vídeo acrescentaria cerca de 360 MB por hora. O tamanho real varia com a imagem e o encoder. Antes de aumentar o volume do piloto, medir armazenamento e bitrate real, comparar compressão de áudio em Opus e avaliar o efeito sobre o reconhecimento das vozes.

O Call.md é a referência para captura em duas fontes, transcrição e resumo. As funções dependentes do Electron e o armazenamento local do Call.md dão lugar à extensão e ao servidor da Vendrix. A Google anunciou o desligamento da Meet Media API em 15 de janeiro de 2027. A Meet REST API continua disponível e pode ser avaliada para reconciliar nomes e trechos após a reunião quando uma transcrição nativa tiver sido gerada e o usuário tiver acesso ao artefato. [Call.md](../../call.md/README.md) · [Notas de versão do Google Meet](https://developers.google.com/workspace/meet/release-notes) · [Trechos da transcrição oficial do Meet](https://developers.google.com/workspace/meet/api/guides/artifacts)

O canal do microfone tem o papel **Você**. O canal da aba tem várias vozes misturadas. Para o primeiro piloto, o servidor separa as trilhas e transcreve cada uma em português do Brasil; aplica o diarizador na trilha remota. O resultado esperado são rótulos para as pessoas que falaram e chegaram audíveis à aba. Nos casos de sobreposição, eco, voz curta ou atribuição incerta, devemos medir o erro e permitir correção. A associação de cada rótulo a um nome é uma etapa de confirmação. [Deepgram Nova-3 em português](https://developers.deepgram.com/changelog/2026/5/13) · [Diarização em streaming](https://developers.deepgram.com/docs/diarization/)

## Alternativas para a captura

| Provedor | Código e operação | Diarização e vídeo no Meet |
| --- | --- | --- |
| Recall.ai | API gerenciada. Os exemplos de integração têm código aberto e a captura roda no serviço do fornecedor. | Áudio ao vivo por participante, com até 16 falantes simultâneos, e gravação. O áudio de compartilhamento fica fora do fluxo separado. [Áudio por participante](https://docs.recall.ai/docs/how-to-get-separate-audio-per-participant-realtime) · [Gravações](https://docs.recall.ai/docs/recordings-and-media) |
| Meeting BaaS | Núcleo sob BSL 1.1 com restrições comerciais e conversão para Apache 2.0 após 18 meses de cada release. A instalação documentada usa Kubernetes. | Streaming de áudio misturado e eventos de falante. A versão 2.9 compõe câmeras e compartilhamento em MP4. [Licença](https://www.meetingbaas.com/en/legal/license) · [Instalação](https://docs.meetingbaas.com/self-hosting) · [Streaming](https://docs.meetingbaas.com/api-v2/streaming) · [Versão 2.9](https://docs.meetingbaas.com/api-v2/releases/v2-9-0) |
| Attendee | API gerenciada e código disponível para instalação própria. A Elastic License 2.0 restringe oferecer acesso hospedado a um conjunto substancial das funções do software. | Legendas ou transcrição de áudio com nome por participante. A API entrega a transcrição durante a reunião e o MP4 ao final. Há interfaces separadas de áudio e vídeo em tempo real para outra etapa. [Repositório](https://github.com/attendee-labs/attendee) · [Licença](https://github.com/attendee-labs/attendee/blob/main/LICENSE) · [Transcrição](https://docs.attendee.dev/guides/transcription) · [Gravação](https://docs.attendee.dev/api-reference/tag/bots/get/api/v1/bots/object_id/recording) |
| Vexa | Núcleo estável v0.12.28 sob Apache 2.0, com implantação própria. | Transcrição atribuída por falante disponível por API. O caminho de gravação documentado nessa versão entrega áudio. [Repositório](https://github.com/Vexa-ai/vexa) · [Gravação v0.12.28](https://github.com/Vexa-ai/vexa/blob/v0.12.28/docs/docs/api/meetings.mdx) |

O **Attendee** é a escolha para o piloto. A consulta de transcrição na própria API permite testar a atribuição por nome e a gravação de vídeo com o servidor local da Vendrix. A extensão envia o código da sala ao servidor após a confirmação, o bot entra como participante e a Vendrix atualiza o painel pelo WebSocket. O servidor baixa o MP4 no fim e usa a transcrição para o resumo e para a memória comercial. A opção padrão **Aba do Chrome** transmite seus três canais ao servidor, com os sinais acústicos calculados a partir das duas trilhas de áudio. [Instalação e teste](README.md#piloto-com-bot-attendee)

Para validar as duas fontes, usar uma reunião autorizada com um vendedor e dois convidados, alternar falas, sobrepor algumas frases e compartilhar uma aba com som. Medir atribuição de falante, cobertura do texto, latência até o painel, entrada e saída do bot, reprodução do MP4 e custo por hora útil. O piloto usa a API. A eventual oferta hospedada de uma instância própria precisa de avaliação das condições da licença.

## Marcos

| Marco | Entrega | Critério de aceite |
| --- | --- | --- |
| 1. Captura e retorno | Extensão Chrome, microfone, áudio e vídeo da aba, WebSocket e gravação no servidor. | Uma reunião consentida gera dois canais audíveis e vídeo da aba. Encerrar produz um WAV e um WebM reproduzíveis. Fechar a aba ou cair a conexão preserva os dados recebidos. |
| 2. Diarização e pós-call | Calibrar a transcrição ao vivo, consolidar a transcrição rotulada e gerar o resumo com a IA. O adaptador inicial já está no servidor local. | Em reuniões em pt-BR com um vendedor e dois convidados, conferir as falas por voz, a ordem dos trechos, as sobreposições e a referência ao minuto no resumo. Antes de um piloto remoto, implementar WSS, autenticação, isolamento por empresa, controle de acesso e retenção dos artefatos. |
| 3. Memória antes da call | A extensão cadastra oportunidades e playbook. O servidor recupera passagens por termos e reaproveita notas revisadas com referência a uma fala. | Duas sessões simuladas recuperam uma nota da primeira call sem incluir dados de outra oportunidade. Avaliar com material e reuniões reais. |
| 4. Copiloto em tempo real | O servidor envia falas recentes, contexto recuperado e sinais de áudio ao provedor selecionado. O painel apresenta uma pergunta ou um próximo passo com referências e opção de dispensa. | Conferir as referências e medir a latência e a frequência de sugestões em reuniões de teste. Gemini, GPT da OpenAI e Groq usam a mesma interface local. |
| 5. Sentimento e sinais de conversa | O painel exibe sentimentos expressos em falas remotas, com a fala usada como evidência. O servidor estima pausas, atividade simultânea nas duas trilhas e ritmo do vendedor. | Em amostras autorizadas com revisão humana, medir quando o sistema dispara uma sugestão justificável e quando deve se abster. Medir desempenho com variação de sotaque, microfone e ruído. |

Para a memória comercial, o servidor mantém dois acervos com regras de acesso próprias. O playbook da empresa fornece material de vendas, produtos e objeções típicas. A oportunidade fornece fatos confirmados, compromissos e histórico daquele cliente. Antes da conversa, o vendedor pode revisar o briefing. Ao fim, novos fatos entram com referência à reunião e ao trecho, após revisão. Começar com uma busca simples sobre documentos de teste é suficiente para validar a qualidade do contexto recuperado.

Para sentiment analysis, a unidade é o trecho ou tópico comercial. Uma fala como “o prazo nos preocupa” permite apresentar uma preocupação declarada e sugerir investigar a data limite. Para Affective Computing, a primeira hipótese é usar sinais observáveis, como fala sobreposta, para orientar o vendedor a dar espaço ou fazer uma pergunta. Rótulos emocionais inferidos da voz exigem validação e autorização específicas. A orientação de teste deve mostrar a evidência e permitir que o vendedor descarte a sugestão.

## Primeira rodada

Estimativas para uma pessoa, a confirmar. O escopo é `vendrix` e o projeto é `vendrix-meet`. Responsável e datas da validação ainda estão em aberto e dependem da disponibilidade de participantes e provedores de teste.

| ID | Tarefa | Status | Esforço | Dependência | Aceite |
| --- | --- | --- | --- | --- | --- |
| VM-01 | Capturar e transmitir microfone, som e vídeo da aba | Testado no Chrome com mídia de teste | 3–5 h | Chrome com extensão carregada | A gravação tem duas trilhas de áudio e vídeo reproduzível da aba. |
| VM-02 | Gravar sessão e devolver eventos ao painel | Testado com respostas simuladas | 2–4 h | VM-01 e servidor Node | WAV, WebM e metadados são salvos e uma sessão interrompida preserva os dados recebidos. |
| VM-03 | Validar reunião no Meet | Pendente de reunião de teste | 1–2 h | VM-01, VM-02 e dois participantes | Checar permissões, dispositivos, escuta de cada trilha, vídeo com compartilhamento de tela e fechamento da aba. |
| VM-04 | Avaliar diarização e resumo em pt-BR | Pendente de provedores e reunião de teste | 2–4 h | VM-03, chaves e três participantes | Anotar quem falou a cada trecho de referência, medir o tempo até a transcrição e revisar o resumo contra a reunião. |

Use uma reunião curta, com falas alternadas e um trecho de sobreposição, para localizar as primeiras limitações. Registre diferenças entre os trechos esperados e reconhecidos por falante, além dos segundos entre a fala e a versão exibida. Em caso de problema, interrompa a sessão no painel ou feche a aba, pare o servidor e desative a extensão pelo Chrome. [Instalação e teste local](README.md)
