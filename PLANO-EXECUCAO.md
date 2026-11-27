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

A recomendação para o piloto é manter a extensão como fonte padrão. Se a atribuição de falas remotas ficar aquém do necessário, testar primeiro o Recall.ai como segunda fonte de captura. Sua API documenta áudio separado por participante em tempo real no Meet, com até 16 falantes simultâneos, e gravação da reunião. O fluxo separado deixa de fora o áudio de compartilhamento de tela em tempo real. Um bot precisa entrar na reunião e sua admissão passa a fazer parte da experiência. [Recall.ai, áudio por participante](https://docs.recall.ai/docs/how-to-get-separate-audio-per-participant-realtime) · [Gravações e mídia](https://docs.recall.ai/docs/recordings-and-media)

Meeting BaaS é candidato se a prioridade for MP4 pós-reunião com câmeras e compartilhamento sem a interface da chamada. O streaming documentado oferece áudio misturado e eventos de falante. Attendee documenta áudio e vídeo por participante e tem opção de hospedagem própria. No Meet, o vídeo ao vivo depende das câmeras renderizadas no layout escolhido pelo bot. Vexa é uma referência para transcrição e atribuição de falante em infraestrutura própria. Na documentação consultada, o Open Core v0.12 consulta a transcrição ao vivo por polling e o caminho de gravação persiste áudio. [Meeting BaaS, versão 2.9](https://docs.meetingbaas.com/api-v2/releases/v2-9-0) · [Streaming](https://docs.meetingbaas.com/api-v2/streaming) · [Attendee, áudio](https://docs.attendee.dev/guides/realtimeaudio) · [Vídeo](https://docs.attendee.dev/guides/realtimevideo) · [Vexa, status](https://github.com/Vexa-ai/vexa#-status--roadmap) · [Gravação](https://github.com/Vexa-ai/vexa/blob/main/docs/docs/api/meetings.mdx)

Se houver necessidade de bot, comparar a mesma reunião autorizada em pt-BR nos dois fluxos. Usar um vendedor e dois convidados, alternar falas, sobrepor algumas frases e compartilhar uma aba com som. Revisar quem falou nos trechos anotados, latência até o painel, imagem e som da apresentação, entrada do bot e custo por hora útil. A comparação é documental até que esse teste seja feito.

## Marcos

| Marco | Entrega | Critério de aceite |
| --- | --- | --- |
| 1. Captura e retorno | Extensão Chrome, microfone, áudio e vídeo da aba, WebSocket e gravação no servidor. | Uma reunião consentida gera dois canais audíveis e vídeo da aba. Encerrar produz um WAV e um WebM reproduzíveis. Fechar a aba ou cair a conexão preserva os dados recebidos. |
| 2. Diarização e pós-call | Calibrar a transcrição ao vivo, consolidar a transcrição rotulada e gerar o resumo com a IA. O adaptador inicial já está no servidor local. | Em reuniões em pt-BR com um vendedor e dois convidados, conferir as falas por voz, a ordem dos trechos, as sobreposições e a referência ao minuto no resumo. Antes de um piloto remoto, implementar WSS, autenticação, isolamento por empresa, controle de acesso e retenção dos artefatos. |
| 3. Memória antes da call | Preparar a sessão com o ID da oportunidade, anotações, decisões anteriores e material de vendas aprovado. Recuperar os trechos relevantes no servidor com RAG. | Uma segunda conversa com a mesma oportunidade traz uma objeção e o próximo passo da anterior com fonte. Um teste com outro cliente confirma que o contexto e os documentos privados continuam isolados. |
| 4. Copiloto em tempo real | Usar a fala mais recente, o contexto recuperado e o playbook para sugerir uma pergunta ou um próximo passo. | Cada sugestão indica a fala ou o material que a sustentou. O vendedor decide se quer usar, ignorar ou dispensar a sugestão. Medir a latência após a fala e a frequência de avisos nas sessões de teste. |
| 5. Sentimento e sinais de conversa | Avaliar sentimento expresso no texto e sinais acústicos como ritmo, pausas e sobreposição. Usar evidência por trecho para testar orientações sobre condução da reunião. | Em amostras autorizadas com revisão humana, medir quando o sistema dispara uma sugestão justificável e quando deve se abster. Medir desempenho com variação de sotaque, microfone e ruído. |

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
