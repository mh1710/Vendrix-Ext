# Fluxo de integração e testes da Vendrix

Este roteiro usa a versão da ramificação `experimento/attendee`. O servidor Node.js e a extensão Chrome pertencem ao mesmo repositório. Use a mesma máquina para os dois, pois a extensão se conecta a `127.0.0.1:8787`.

## 1. Instale as dependências e rode os testes automatizados

Use Node.js 22.14 ou superior e Chrome 116 ou superior. Comece na pasta que contém `Vendrix` e rode os comandos abaixo.

```bash
cd Vendrix/Extensao
node --version
npm ci
npm test
```

A suíte usa mídia e respostas simuladas. Ela verifica a gravação, a transcrição em dois modos, a escolha do provedor de IA e a recuperação de notas por oportunidade. Siga para a instalação no Chrome quando todos os testes passarem.

## 2. Carregue a extensão e copie o ID

1. Abra `chrome://extensions` e ative **Modo do desenvolvedor**.
2. Clique em **Carregar sem compactação** e selecione a pasta `Vendrix/Extensao/extension`, que contém o `manifest.json`. Se ela já estiver carregada desse diretório, use o botão **Recarregar** no cartão.
3. Copie o **ID** exibido no cartão **Vendrix para Google Meet**. Ele autoriza a extensão a usar a memória e as integrações externas do servidor. [Guia do Chrome](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world)

## 3. Configure e inicie o servidor local

Crie ou edite `Vendrix/Extensao/.env`. Substitua `ID_COPIADO_DO_CHROME` pelo ID da etapa anterior. Use o diretório de teste para separar os exemplos do histórico que você já tiver.

```dotenv
VENDRIX_EXTENSION_ID=ID_COPIADO_DO_CHROME
VENDRIX_RECORDINGS_DIR=./recordings/teste
```

Para o primeiro teste de gravação, deixe apenas essas configurações ativas. Se o seu `.env` já tiver chaves ou um seletor de IA, comente essas linhas com `#` e retome a configuração na etapa 6. Se você omitir `VENDRIX_RECORDINGS_DIR`, o servidor usará `recordings/`.

Na raiz de `Vendrix/Extensao`, execute `npm start` e deixe o terminal aberto. Em outro terminal, confira a resposta com `curl`.

```bash
curl -fsS http://127.0.0.1:8787/healthz
```

O servidor deve devolver `{"status":"ok"}`. Ao testar a memória na próxima etapa, use o ID da extensão carregada nessa mesma instalação do Chrome.

## 4. Cadastre o playbook e a oportunidade antes da reunião

No Chrome, fixe a Vendrix na barra de extensões, abra o painel pelo ícone, escolha **Análise em tempo real** na home e expanda **Memória comercial**.

1. Abra **Playbook de vendas**. Cole regras que valem para várias oportunidades, como escopo da oferta, perguntas de diagnóstico, objeções frequentes e formas de propor o próximo passo. Organize cada assunto em um parágrafo curto com palavras usadas nas reuniões. Clique em **Salvar playbook** e aguarde **Playbook salvo.**
2. Em **Oportunidade da reunião**, escolha **Nova oportunidade…**. Preencha **Nome da oportunidade** e **Contexto, objeções e compromissos**. Registre o objetivo da reunião, fatos confirmados, pendências, prazos e próximos passos já combinados.
3. Clique em **Salvar oportunidade**. Confirme que ela aparece selecionada no campo **Oportunidade da reunião**. A Vendrix usa a seleção e os textos salvos no momento em que a gravação começa.

### Exemplo de playbook para colar

```text
Homologação e prazo
Quando o cliente mencionar prazo de homologação, confirme a data limite, quem decide o aceite e quais acessos ou aprovações faltam.

Acessos para o piloto
Se houver dúvidas sobre acessos, confirme quem enviará a lista e em qual data. Combine uma revisão depois que a lista for recebida.

Próximo passo
Encerre resumindo a ação acordada, o responsável e o prazo. Confirme a disponibilidade antes de assumir um compromisso de entrega.
```

### Exemplo de oportunidade para colar

Use **Conta Demo - Homologação** no campo **Nome da oportunidade** e o texto abaixo no campo de contexto.

```text
O cliente fictício usa Google Meet nas reuniões de venda e quer validar um piloto.
Nesta reunião, queremos confirmar o prazo de homologação e os acessos necessários.
O cliente confirmou que possui uma sala de teste no Meet.
Falta confirmar a data limite, o responsável pelo aceite e a lista de acessos.
```

O playbook é compartilhado entre as oportunidades desta instalação e aceita até 12 mil caracteres. Cada oportunidade tem seu contexto de até 6 mil caracteres e seu histórico de notas. O servidor consulta esses textos por termos presentes na conversa. Os dados ficam em `memory.json` dentro do diretório de gravações.

## 5. Valide primeiro a captura pela aba

1. Entre em uma reunião de teste com outra pessoa. Com a aba dessa reunião ativa, clique no ícone da Vendrix. Na home, escolha **Gravação** e selecione **Aba do Chrome**.
2. Se o painel mostrar **Autorizar microfone**, clique no link. Na guia que abrir, clique em **Permitir acesso** e autorize o Chrome. Volte à reunião, confirme a concordância dos participantes no painel e clique em **Iniciar gravação**.
3. Alterne uma fala sua com uma do convidado. Confira os níveis de **Microfone** e **Áudio da aba**. Exiba também uma imagem ou compartilhe a tela para produzir um trecho de vídeo fácil de reconhecer.
4. Clique em **Encerrar sessão** e copie o identificador **Sessão** exibido no resultado. Abra a pasta correspondente no diretório de gravações e reproduza `audio.wav` e `video.webm`. No WAV, o lado esquerdo contém o microfone e o direito contém o áudio da aba. O WebM contém a imagem da aba.

O teste de Gravação passa quando as duas fontes de áudio estão audíveis e o vídeo corresponde à imagem exibida na reunião.

## 6. Configure a transcrição e a IA

Com a sessão anterior encerrada, acrescente ao mesmo `.env` a chave do modo que você vai testar. Use o diretório de gravações que já contém o playbook e a oportunidade.

| Origem da gravação | Onde obter a chave | Linha a adicionar no `.env` |
| --- | --- | --- |
| **Bot Attendee** | Crie uma chave de API no projeto do Attendee. [Repositório do Attendee](https://github.com/attendee-labs/attendee) · [API de bots](https://docs.attendee.dev/api-reference/tag/bots/post/api/v1/bots) | `ATTENDEE_API_KEY=<chave do Attendee>` |
| **Aba do Chrome** | Crie uma chave no projeto do Deepgram. [Chaves do Deepgram](https://developers.deepgram.com/docs/create-additional-api-keys) | `DEEPGRAM_API_KEY=<chave do Deepgram>` |

No modo Attendee, a transcrição usa as legendas do Meet em português do Brasil e traz os nomes informados pelo bot. O MP4 chega ao servidor após o encerramento. Para uma instância própria, use `ATTENDEE_BASE_URL` com a URL dessa instância. [Transcrição do Attendee](https://docs.attendee.dev/guides/transcription) · [Download da gravação](https://docs.attendee.dev/api-reference/tag/bots/get/api/v1/bots/object_id/recording)

Em seguida, escolha um provedor para as sugestões, o sentimento expresso e o resumo. Este exemplo usa uma chave do projeto no **Groq Free Plan**. [Chaves do Groq](https://console.groq.com/keys) · [Limites do Groq](https://console.groq.com/docs/rate-limits)

```dotenv
VENDRIX_LLM_PROVIDER=groq
GROQ_API_KEY=CHAVE_DO_PROJETO_GROQ
```

| Provedor | Seletor | Chave |
| --- | --- | --- |
| Groq | `VENDRIX_LLM_PROVIDER=groq` | `GROQ_API_KEY`. [Groq Quickstart](https://console.groq.com/docs/quickstart) |
| Gemini | `VENDRIX_LLM_PROVIDER=gemini` | `GEMINI_API_KEY`. [Chaves do Gemini](https://aistudio.google.com/docs/api-key) |
| GPT da OpenAI | `VENDRIX_LLM_PROVIDER=openai` | `OPENAI_API_KEY`. [OpenAI Quickstart](https://developers.openai.com/api/docs/quickstart) |

Troque o seletor e use a chave correspondente se quiser testar outro provedor. Guarde as chaves no `.env` do servidor, que é ignorado pelo Git. Confirme o encerramento da sessão, pare o processo com `Ctrl+C`, rode `npm start` e repita o `curl` da etapa 3.

## 7. Faça uma reunião de teste completa

1. Entre no Meet. Abra a Vendrix pelo ícone e escolha **Análise em tempo real** na home. Confira **Conta Demo - Homologação** em **Oportunidade da reunião** e selecione a origem configurada.
2. Com a concordância dos participantes, clique em **Iniciar análise** para a aba ou **Enviar bot para a reunião** para o Attendee. Se o bot ficar na sala de espera, admita-o pelo Meet e aguarde **Bot gravando a reunião**.
3. Use três pessoas e alterne as falas. O vendedor pode perguntar «O que falta para a homologação?». Ana pode responder «O prazo de homologação nos preocupa». Bruno pode dizer «Eu envio a lista de acessos até quinta-feira». Inclua um trecho curto de sobreposição e alguns segundos de compartilhamento de tela.
4. Veja as falas em **Transcrição**. Em **Papéis na reunião**, atribua **Vendedor**, **Cliente** e **Equipe de apoio** conforme as pessoas aparecem. No Attendee, confira os nomes. Na aba do Chrome, use **Você**, **Participante 1** e os demais rótulos da sessão. Registre qualquer troca de falante, fala ausente ou atraso relevante.
5. Em **Orientação ao vivo**, abra **Referências** se houver sugestão e compare a evidência com a fala e o playbook. Se houver **Sentimento expresso**, confira se o trecho sustenta a classificação. As solicitações ao modelo agrupam falas e têm intervalo mínimo de 25 segundos, ou 40 segundos com Groq.
6. Clique em **Destacar painel** e use **Manter no topo**, se disponível. Abra outra aba e confira se a janela continua exibindo as falas. Mantenha a aba da reunião aberta até encerrar a gravação.
7. Clique em **Encerrar sessão** e aguarde **Resultado da sessão**. No Attendee, aguarde a saída do bot e o processamento do MP4.

## 8. Confira os arquivos e valide a memória na segunda reunião

No resultado, copie o identificador da sessão e abra `recordings/teste/<id-da-sessão>/` ou o caminho que configurou na etapa 3.

| Arquivo | O que conferir |
| --- | --- |
| `audio.wav` e `video.webm` ou `recording.mp4` | Reproduza os arquivos. Confirme as fontes de áudio e a imagem compartilhada. |
| `transcript.json` | Compare texto, rótulo ou nome do falante e ordem dos trechos com a reunião. |
| `summary.md` | Confira se o responsável e o prazo aparecem de acordo com o que foi falado, com a indicação de minuto nos pontos importantes. |
| `insights.json` | Confira oportunidade, sugestões e evidências quando houver análises. |
| `metadata.json` | Confira o modo de captura, a oportunidade, os estados da gravação e do resumo e, no Attendee, o ID e estado do bot. |

1. No painel, abra **Guardar nota na oportunidade**, escolha em **Fala de referência** o trecho sobre a lista de acessos e escreva em **Nota revisada** o compromisso que você confirmou na reunião. Por exemplo, «Bruno confirmou que enviará a lista de acessos para homologação até quinta-feira».
2. Clique em **Guardar nota**, reabra **Memória comercial** e confira se ela aparece em **Notas de reuniões anteriores** na oportunidade.
3. Faça outra sessão com essa mesma oportunidade. Retome a lista de acessos e a homologação. Confirme que a nota continua acessível e, se o copiloto a recuperar, que ela aparece em **Referências** como **Nota revisada de reunião anterior**. A suíte automatizada também verifica o reaproveitamento da nota e o vínculo com a oportunidade.

## Onde olhar se uma etapa falhar

| Sintoma | Verificação |
| --- | --- |
| Memória indisponível ou painel sem conexão | Confira a resposta de `/healthz`, copie novamente o ID em `chrome://extensions` e confirme `VENDRIX_EXTENSION_ID`. Reinicie o servidor após editar o `.env`. |
| Captura pela aba bloqueada | Volte para a aba da reunião, clique no ícone da Vendrix e confira a permissão do microfone. |
| Bot aguardando ou impossibilitado de entrar | Confira a admissão pelo anfitrião, a permissão de convidados no Meet e o estado do bot no projeto Attendee. O `metadata.json` guarda o ID do bot quando a API o devolve. |
| Gravação salva com transcrição ou resumo indisponível | Confira a chave do modo de captura, as mensagens do painel, o seletor de IA, a chave correspondente e a cota do provedor. Registre os estados em `metadata.json`. |
| Nota de teste ausente | Confira se a sessão anterior tem transcrição, se você guardou a nota em uma fala final e se escolheu a mesma oportunidade nas duas reuniões. |

Guarde o ID da sessão e o modo testado ao relatar um problema. Registre também qual resultado era esperado e o que apareceu no painel ou nos arquivos.
