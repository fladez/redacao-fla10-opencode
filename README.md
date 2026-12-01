# Redação Virtual — Fla10

Pipeline automatizado de produção de matérias da Redação Fla10, com bots especializados
e supervisão humana.

## O que é

Um pipeline onde cada etapa da produção editorial é executada por um bot:

```
Editor → Pesquisador 1 → Conferidor → [Gate 1] → Pesquisador 2 → Apurador
      → Jornalista → Revisor → [Gate 2] → Pacote de Publicação
```

| Bot | Papel |
|---|---|
| **Editor** | Define a pauta a partir do briefing, do painel e das reservas |
| **Pesquisador 1** | Prospecta assuntos e tendências |
| **Conferidor** | Faz a triagem, separando as pautas relevantes |
| **Pesquisador 2** | Pesquisa profunda, com fontes rastreáveis |
| **Apurador** | Categoriza e verifica os fatos; resolve divergências |
| **Jornalista** | Escreve a matéria no formato escolhido |
| **Revisor** | Revisão final (factual, gramatical, formatação, SEO) |

O **Gate 1** (pauta) e o **Gate 2** (texto final) são aprovações humanas.

## Estrutura

```
apps/pipeline/            Pipeline (Temporal + bots)
apps/dashboard/           Painel local de aprovação (Gates 1 e 2)
packages/types/           Contratos Zod compartilhados
packages/llm/             Camada de LLM (OpenAI, DeepSeek, OpenRouter)
packages/knowledge/       Base de conhecimento curada (RAG + few-shot)
packages/knowledge-scripts/  Sync da base e seed do RAG
```

## Qualidade automatizada

O GitHub Actions (`.github/workflows/quality.yml`) roda em todo push em `main` e
em pull requests: instala com lockfile congelado, faz type-check/build do
workspace e executa as quatro verificações determinísticas — consistência,
datas, serviço e quote. Elas não chamam LLM e não exigem segredos:

```bash
pnpm -w build
pnpm --dir apps/pipeline run verificar:consistencia
pnpm --dir apps/pipeline run verificar:datas
pnpm --dir apps/pipeline run verificar:servico
pnpm --dir apps/pipeline run verificar:quote   # inclui verificar-verificacao.ts
```

## Pré-requisitos

- Node.js 20+
- pnpm 10+
- Docker (para Temporal e PostgreSQL) — ou serviços equivalentes
- Chave da OpenAI (LLMs e embeddings)

## Provedores de LLM

O pipeline aceita OpenAI, DeepSeek e OpenRouter:

| Provedor | `LLM_PROVIDER` | `LLM_BASE_URL` (padrão) | Modelo padrão |
|---|---|---|---|
| OpenAI | `openai` | — | `gpt-4o-mini` |
| DeepSeek | `deepseek` | `https://api.deepseek.com` | `deepseek-chat` |
| OpenRouter | `openrouter` | `https://openrouter.ai/api/v1` | `openai/gpt-4o-mini` |

Exemplo (DeepSeek):

```env
LLM_PROVIDER=deepseek
LLM_API_KEY=sua-chave
LLM_MODEL=deepseek-chat
```

Exemplo (OpenRouter):

```env
LLM_PROVIDER=openrouter
LLM_API_KEY=sua-chave
LLM_MODEL=openai/gpt-4o-mini
OPENROUTER_REFERER=https://fla10.news
OPENROUTER_TITLE=Redação Fla10
```

> **Atenção:** a DeepSeek e o OpenRouter não oferecem embeddings. Para busca
> semântica, configure `EMBEDDINGS_BASE_URL` e `EMBEDDINGS_API_KEY` apontando
> para OpenAI ou outro provedor compatível. Sem isso, a base e a memória
> funcionam com busca textual (`tsvector` em português + `pg_trgm`) e o
> pipeline roda normalmente.
>
> Com Ollama, tudo fica local e sem custo:
>
> ```env
> EMBEDDINGS_BASE_URL=http://127.0.0.1:11434/v1
> EMBEDDINGS_API_KEY=ollama
> EMBEDDINGS_MODEL=bge-m3
> EMBEDDINGS_DIMENSION=1024
> ```
>
> ```bash
> ollama pull bge-m3
> pnpm seed               # regrava a base com os vetores
> ```
>
> Não é preciso instalar extensão no PostgreSQL: com pgvector a busca é feita
> em SQL; sem ele, os vetores ficam em `knowledge_vetores` e a comparação de
> cosseno roda em memória (a base tem poucas centenas de trechos). A dimensão
> fica registrada em `memoria_config`: trocar de modelo com outra dimensão
> exige rodar o seed de novo. Se o Ollama estiver fora do ar, a busca cai
> sozinha para o modo textual.

## Como rodar

```bash
# 1. Ambiente
cp .env.example .env   # preencha LLM_API_KEY e DATABASE_URL

# 2. Banco local (PostgreSQL portátil, sem Docker)
pnpm db:init           # cria o cluster em .pgdata/ e o banco da DATABASE_URL
pnpm db:start          # nas próximas vezes, só sobe o servidor
pnpm db:status
pnpm db:stop

# 3. Base de conhecimento
pnpm install
pnpm sync              # copia o vault para packages/knowledge (exige VAULT_PATH)
pnpm seed              # semeia a base (texto; vetor se houver embeddings)

# 4. Pipeline local (sem Temporal)
pnpm local -- --theme "Flamengo: próximos jogos"
# ou, com Temporal:
pnpm worker            # terminal 1 — worker
pnpm start             # terminal 2 — dispara um workflow
```

Acompanhe em `http://localhost:8080` (Temporal UI). Envie os sinais
`approvePauta` e `approveDraft` para o fluxo avançar.

> `pnpm local` (com ou sem `--auto-approve`) serve para exercitar os bots e
> alimentar a memória editorial, mas **não** cria registro em `execucoes`: sem o
> pacote persistido, a matéria não pode ser exportada nem enviada ao site. Para
> publicar, rode pelo painel (`pnpm dashboard`) — é lá que o Gate 2 aprova e o
> pacote fica disponível para `POST /execucoes/:id/enviar`.

### Painel de aprovação (Gates 1 e 2)

O painel é a forma recomendada de rodar o pipeline: ele executa a mesma
orquestração do `pnpm local`, mas as aprovações chegam pelo navegador.

```bash
pnpm dashboard          # http://127.0.0.1:4321
```

- Roda **uma execução por vez**; as demais ficam na fila em memória.
- O estado de cada execução (pauta, dossiê, texto, revisão, decisões, custo)
  fica na tabela `execucoes` do PostgreSQL local.
- Se o servidor reiniciar no meio de uma execução, ela é marcada como
  **interrompida** ao subir — não há retomada automática.
- O painel escuta apenas em `127.0.0.1` e não tem autenticação; não exponha a
  porta na rede.
- O custo exibido cruza o `execucoes.pauta_id` com `apps/pipeline/bot-runs.jsonl`
  (incluindo o Editor, correlacionado pelo briefing).

Rotas úteis:

| Rota | Uso |
|---|---|
| `GET /` | fila, gates abertos e últimas execuções |
| `GET /execucoes/:id` | pauta, texto, revisão, dossiê e custo |
| `POST /execucoes` | inicia uma execução (`tema`) |
| `POST /execucoes/:id/gate1` | decide a pauta (`decisao=aprovar\|rejeitar`, `motivo`) |
| `POST /execucoes/:id/gate2` | decide o texto final |
| `POST /execucoes/:id/enviar` | envia uma execução publicada ao site (mesmo contrato do `publicar:enviar`) |
| `GET /api/execucoes` | lista em JSON (`limite`, `estado`) |
| `GET /api/execucoes/:id/publicacao` | payload de distribuição de uma execução publicada |
| `GET /api/execucoes/:id/publicacao.html` | HTML autônomo para pré-visualização/download |
| `GET /api/saude` | checagem simples do painel |

As mesmas ações existem em JSON em `/api/execucoes` (envie
`{"aprovada": true}` ou `{"decisao": "rejeitar", "motivo": "..."}`).

### Redação e revisão

Dois controles mantêm o texto honesto quando o dossiê é magro:

- **Faixa pelo dossiê**: `faixaDoDossie` estima quantas palavras a apuração
  sustenta (110 por fato aproveitável, 45 por citação, 35 por dado). Se o dossiê
  não sustenta o piso do formato, o alvo cai para o que os fatos permitem —
  melhor texto curto e honesto do que repetição. As faixas editoriais são:
  prévia 600–780, onde assistir 550–650, reportagem 900–1.200, análise
  700–900. O revisor usa a mesma faixa, então texto curto não é mais
  automaticamente "reprovado".
- **Diversidade de fontes**: o Pesquisador 2 dá a cada veículo uma cota de
  frases, intercala os fatos por domínio (round-robin, até 3 por matéria) e,
  se a extração concentrar em poucas fontes, faz uma passada nas matérias
  ignoradas. Contexto de campanha usa janela de 10 dias.
- **Números do briefing**: números explícitos no briefing (por extenso ou
  dígito, com unidade e qualificador — "duas rodadas de antecedência") são
  carregados na pauta e fatos com número diferente para a mesma grandeza são
  descartados antes da redação. "38 rodadas de campeonato" não conflita com
  "2 rodadas de antecedência".
- **Serviço x palpite**: em prévia/onde assistir, fatos de serviço (data,
  horário, estádio, transmissão, arbitragem, escalação, desfalques) não são
  descartados só porque a URL da fonte traz "palpite" por SEO. Resultado e
  favoritismo continuam impedidos.
- **Escalação x desfalque**: um jogador confirmado como fora não entra na lista
  de provável titular. `conflitoEscalacaoDesfalque` sinaliza a contradição
  antes do Gate 2.
- **Repetição**: fatos duplicados pelo apurador entram uma única vez; os títulos
  das fontes deixam de ir para o prompt (o modelo os transformava em frase); a
  expansão de texto só é aceita se não aumentar a repetição detectada; e a
  revisão pode enxugar o texto inflado, desde que fique dentro da faixa.
- **Consistência após a revisão**: um problema factual apontado na versão
  pré-revisão só reprova a matéria se o trecho citado continuar no pacote final.
  Se o próprio Revisor removeu o trecho do corpo, a ocorrência é marcada como
  `RESOLVIDO`; se ele sobreviveu apenas na meta description ou no resumo, esses
  campos são regenerados a partir do subtítulo e do corpo, sem a frase
  abandonada. Paráfrases sem trecho literal continuam ativas por segurança.
  Verificação: `pnpm --filter @newsroom/pipeline verificar:consistencia`.
- **Meta-discurso**: quando o dossiê é magro, o Revisor tende a explicar o que
  falta ("os dados disponíveis não especificam a escalação", "não há
  informação confirmada", "sem antecipar quem ocupará eventuais vagas") em vez
  de narrar o fato. `discursoMetaNoTexto` detecta as expressões fortes e a
  insistência em `não informa`/`não especifica`. Se a revisão introduzir
  meta-discurso que o texto do Jornalista não tinha, o corpo revisado é
  descartado.
- **Falha da LLM na revisão**: duas tentativas com prompt enxuto; se ainda
  falhar, o texto segue ao Gate 2 como `ajustes` (não `reprovado 0/10`) com a
  nota "revisão automática indisponível" e os problemas automáticos pendentes.
- **Correção de resíduos**: problema automático que sobrevive à revisão
  (repetição, meta-discurso, formatação) dispara uma passada extra focada
  nesses itens. A nova versão só é aceita se reduzir os resíduos e não truncar o
  texto; caso contrário, fica a versão anterior.

A formatação Fla10 também é normalizada na saída do Jornalista (subtítulo
repetido, `<br>` exagerado, tags fora do padrão), então o Revisor recebe texto
já no formato do site.

### Validade temporal do dossiê

`pre_jogo` e `onde_assistir` dependem de um evento que ainda vai acontecer. Duas
regras evitam publicar uma prévia sobre jogo já encerrado:

- **Fato futuro vencido**: se um fato usa linguagem prospectiva ("próxima
  partida", "será", "está marcada") e a data citada já passou, o Apurador o
  rebaixa para `nao_confirmada`. A quote continua verdadeira em relação à fonte;
  o que mudou foi o calendário.
- **Aptidão do formato**: sem nenhuma data futura utilizável, o runner para em
  `dados_insuficientes` antes do Jornalista, com o motivo explicando que é
  preciso reclassificar a pauta (por exemplo, como pós-jogo) ou apurar a próxima
  partida.

As regras estão em `apps/pipeline/src/lib/datas.ts` e podem ser verificadas sem
LLM: `pnpm --filter @newsroom/pipeline verificar:datas`.

Para esses dois formatos, o Pesquisador 2 faz buscas extras na web geral, na
agenda oficial do clube e em veículos de TV/esporte (além da busca por
notícias) e pede quatro fatos separados: data, horário, estádio e transmissão.
O provedor de notícias não indexa páginas de serviço, que é onde ficam horário e
TV. A página oficial da partida na CBF (`.../jogos/.../ano/confronto/id`)
também é buscada com o ano na consulta e restrita a `cbf.com.br` — sem o ano, a
busca não a encontra. Resultados do jogo de ida (mando invertido) são
descartados: são outro evento, com tabela, desfalques e transmissão de outro
momento.

`onde_assistir` ainda faz uma busca de contexto (momento, posição, desfalques):
o formato tem 550–650 palavras e o serviço sozinho não sustenta o texto sem
repetição.

### Verificação do quote

O Apurador só confirma um fato se o trecho citado existir na página da fonte.
A comparação ignora acento, caixa e pontuação — e também espaço, porque páginas
de grade de jogos montam o texto em células e a extração entrega
"16:30Sábado" onde a fonte publica "16:30 Sábado". Sem essa tolerância, quotes
legítimos da CBF eram recusados e o dossiê inteiro virava `nao_confirmada`,
bloqueando `onde_assistir` mesmo com transmissão confirmada na fonte oficial.
Cada trecho precisa ter pelo menos 40 caracteres e 8 palavras: palavra solta
("Globo") não sustenta fato.

Verificação sem LLM:
`pnpm --filter @newsroom/pipeline verificar:quote`.

### Serviço de transmissão

`onde_assistir` é o único formato que exige transmissão confirmada. O dossiê
precisa de um fato utilizável (confirmado, contexto ou atribuído) citando canal
ou plataforma — TV, streaming, Premiere, Sportv, ESPN etc. Sem isso, o runner
para em `dados_insuficientes` antes do Jornalista, em vez de entregar uma prévia
genérica sem o serviço que dá nome ao formato. `pre_jogo` continua aceitando
dossiê sem TV, desde que tenha data futura válida.

Quando CBF/clube e um site secundário divergem sobre os canais, a transmissão
oficial vence: `preferirTransmissaoOficial` descarta o fato de transmissão que
só tem fonte secundária, para o texto não publicar dois serviços diferentes.

Verificação sem LLM:
`pnpm --filter @newsroom/pipeline verificar:servico`.

### Memória editorial

O PostgreSQL guarda duas tabelas além da base de conhecimento:

- `publicacoes` — matérias aprovadas no Gate 2;
- `pautas` — toda pauta triada, com o motivo da aprovação ou rejeição.

O Conferidor compara o título proposto por trigrama: acima de `0,72` a pauta é
bloqueada sem consultar o modelo; entre `0,35` e `0,72` o modelo decide com o
score em mãos. A memória é a fonte autoritativa: se nenhum registro medir pelo
menos `0,35`, um `duplicado=true` do modelo é ignorado — isso evita bloquear
pautas inéditas por alucinação a partir de notas internas. Sem provedor de
embeddings a busca é textual (`tsvector` em português + `pg_trgm`); com
`EMBEDDINGS_BASE_URL`/`EMBEDDINGS_API_KEY` configurados, o `pnpm seed` também
grava vetores — em `vector(N)` quando a extensão pgvector existe, senão em
`knowledge_vetores` (bytea), comparados por cosseno em memória.

Para importar o histórico de `bot-runs.jsonl`:

```bash
pnpm --filter @newsroom/pipeline exec tsx src/scripts/backfill-memoria.ts --dry-run
pnpm --filter @newsroom/pipeline exec tsx src/scripts/backfill-memoria.ts
```

### Publicação e distribuição

O pipeline **não envia nada para o CMS sozinho**. Depois da aprovação humana no
Gate 2, a execução fica com `estado = publicada` e pode ser exportada no
contrato de distribuição:

```bash
pnpm publicar:export -- --execucao <uuid>
# opcional: --destino ./saida
```

O comando grava em `apps/pipeline/publicacoes/` (ignorado pelo git):

- `<slug>.json` — payload versionado, com `id` idempotente (= `pautaId`),
  `checksum`, SEO, ficha técnica, resumo para IA e datas de aprovação/publicação;
- `<slug>.html` — documento autônomo com canonical, Open Graph e JSON-LD
  `NewsArticle`, útil para pré-visualizar e como fallback.

O mesmo payload está disponível no painel em
`/api/execucoes/:id/publicacao` e o HTML em `/api/execucoes/:id/publicacao.html`.
Só execuções `publicada` são exportadas; rejeitadas ou em andamento retornam
erro. A exportação é idempotente: repetir o comando produz os mesmos bytes.

#### Capa da matéria

A imagem de capa sai do próprio dossiê, sem upload para o Storage:

- a descoberta (`packages/types/src/imagem.ts`) lê `og:image`/`twitter:image` das
  páginas das fontes, começando pela fonte `primaria` e descendo para
  `jornalistica`, `especializada` e `relato`;
- a URL precisa responder `image/*` (SVG é recusado) e ter tamanho mínimo, para
  não virar ícone ou pixel de rastreamento;
- páginas de loja (Amazon, Mercado Livre, Shopee etc.) e redes sociais são
  ignoradas: ali a imagem é foto de produto ou avatar, não capa editorial;
- o crédito é derivado do domínio da página que declarou a imagem
  (`Foto: terra.com.br`, `Reprodução/Instagram`) e vai para `imageCredit`;
- sem candidata utilizável, o site usa `imagem-canal.png` como fallback.

```bash
pnpm publicar:export -- --execucao <uuid> --sem-imagem        # ignora o dossiê
pnpm publicar:enviar -- --execucao <uuid> --imagem <url> --credito-imagem "Foto: ..."
```

A capa entra no `checksum`, então trocar só a imagem já atualiza o documento no
destino. O site não aponta `next/image` para a fonte original: a rota
`POST /api/publicacoes` reescreve a URL externa para
`https://fla10.news/api/proxy-image?url=…`, e esse proxy (https, sem IPs
privados, timeout, só `image/*`) é o único host liberado em
`images.remotePatterns`. Assim uma fonte nova não exige deploy de configuração.

#### Envio para o site

O site Fla10 é o projeto Next.js em `../FLA10/fla10news`, publicado no Firebase
App Hosting e lido do Firestore `fla10-f6f4b`. O envio usa a rota
`POST /api/publicacoes` desse projeto:

```bash
pnpm publicar:enviar -- --execucao <uuid>
pnpm publicar:enviar -- --execucao <uuid> --dry-run   # mostra o que seria enviado
pnpm publicar:enviar -- --execucao <uuid> --rascunho  # grava como draft no site
```

- `PUBLICACOES_URL` (padrão `https://fla10.news`) e `PUBLICACOES_TOKEN` ficam no
  `.env` do pipeline; o token precisa ser o mesmo configurado no App Hosting.
- O destino é idempotente por `pautaId`: o documento no Firestore usa o próprio
  `pautaId` como ID. Reenviar com o mesmo `checksum` responde `inalterada` e não
  escreve nada; com texto diferente, atualiza o mesmo documento.
- A rota mapeia `editoria` para `mainCategory`/`category` (Futebol, Basquete,
  Vôlei, E-Sports, Olímpicos) e preenche SEO, autor, resumo e imagem. Sem
  `imagemUrl`, usa a imagem institucional do site.
- Depois de gravar, a rota invalida o cache do Firestore e chama
  `revalidatePath` na home, na listagem e na matéria.
- O envio tem 3 tentativas com espera crescente para erros de rede, 408, 429 e
  5xx. Erros de validação (401/409/422) não são repetidos.
- `--rascunho` grava `status = draft`: a matéria fica visível no admin do site,
  mas não na área pública. É útil para pré-visualizar antes de liberar.

> **Atenção:** o projeto do App Hosting é `fla10news-prod-2026`, mas os dados
> lidos pelo site estão no Firestore `fla10-f6f4b`. Limpar ou apagar documentos
> no projeto de hospedagem não remove a matéria do ar — a manutenção precisa ser
> feita em `fla10-f6f4b`.

O contrato fica em `packages/types/src/distribuicao.ts`.

#### Configuração do lado do site

A rota vive em `src/app/api/publicacoes/route.ts` e exige
`PUBLICACOES_TOKEN` no ambiente de runtime. No App Hosting:

```bash
firebase apphosting:secrets:set PUBLICACOES_TOKEN --project fla10news-prod-2026
firebase apphosting:secrets:grantaccess PUBLICACOES_TOKEN \
  --backend fla10news --project fla10news-prod-2026
```

As escritas no Firestore são autenticadas por uma conta de serviço do próprio
Firebase Auth (o plano Spark/Blaze sem service account key), com papel `admin`
no documento `users/<uid>`:

- usuário: `redacao-virtual@fla10.news` (senha em `.secrets/pipeline-site.json`,
  fora do git);
- `src/lib/server-session.ts` faz login preguiçoso e reutiliza a sessão por
  instância (`PIPELINE_EMAIL`/`PIPELINE_PASSWORD`);
- a rota, as 42 server actions do admin e os contadores de visualização chamam
  `garantirSessaoServidor()` antes de escrever.

No `apphosting.yaml`:

```yaml
env:
  - variable: PUBLICACOES_TOKEN
    secret: PUBLICACOES_TOKEN
    availability:
      - RUNTIME
  - variable: PIPELINE_EMAIL
    value: redacao-virtual@fla10.news
    availability:
      - RUNTIME
  - variable: PIPELINE_PASSWORD
    secret: PIPELINE_PASSWORD
    availability:
      - RUNTIME
```

As regras restritas de `firestore.rules` estão publicadas no projeto
`fla10-f6f4b`:

```bash
firebase deploy --only firestore:rules --project fla10-f6f4b
```

Resumo do que elas garantem:

- leitura pública para o conteúdo (notícias, colunas, galeria, analytics…);
- escrita apenas para `admin`/`superadmin`;
- `users` só é lido pelo próprio usuário ou por admin — a lista pública de
  e-mails deixou de existir;
- ninguém consegue alterar o próprio `role` ou `isBlocked` (nem se promover);
- cada torcedor grava apenas o próprio voto em
  `match_ratings/{matchId}/user_votes/{uid}`.

Validação executada após o deploy: escrita anônima em `news` → 403, escrita
autenticada → 200, autopromoção a `admin`/`superadmin` → 403, contadores de
visualização incrementando com sessão de serviço.

#### Autorização das actions do painel

Como as server actions escrevem com a conta de serviço (que é admin), elas
precisam confirmar **quem** chamou. Sem isso, qualquer visitante que descobrisse
o ID de uma action no bundle conseguiria escrever no banco.

- `src/context/auth-context.tsx` grava o ID token do Firebase no cookie
  `rv_sessao` (`path=/`, `samesite=lax`, `secure` em https) e o renova a cada
  `onIdTokenChanged`, limpando no logout.
- `src/lib/autorizacao.ts` expõe `exigirAdmin()`: valida o token no Identity
  Toolkit, lê o próprio documento em `users` com o token do usuário e exige
  papel `admin`/`superadmin` e `isBlocked = false`. O resultado fica em cache
  por 60 s por token.
- As 42 actions do admin começam com `await exigirAdmin();` antes de
  `garantirSessaoServidor()`.

Validação: sem cookie a action é recusada, usuário comum recebe "sem permissão"
e um admin executa a escrita normalmente. Em produção, o painel foi aberto com
uma conta de teste admin, a lista de inscritos carregou (leitura de `users` como
admin) e o formulário "Próximo Jogo" salvou via action com sessão de serviço;
a conta de teste foi removida depois.

#### Proxy de imagens

`/api/proxy-image` é público, então recusa `http`, hosts privados/loopback
(inclusive o metadata do provedor), destinos que não devolvem `image/*` e valida
cada salto de redirecionamento, com timeout de 8 s.

O proxy pede a versão mais leve (AVIF/WebP) para exibir na página, mas
WhatsApp e Facebook não aceitam AVIF em prévia de link. Por isso os metadados
sociais (`og:image`, `twitter:image`, JSON-LD) usam a mesma URL com
`formato=jpeg`, que faz o proxy negociar JPEG com a origem. O corpo do texto
continua em AVIF.

## Contratos

Os contratos entre os bots estão em `packages/types/src/schemas.ts` (Zod).
A base de conhecimento e o mapa arquivo → bot estão em `packages/knowledge/README.md`.

## Destaques

- **Taxonomia de afirmações** com 6 categorias (confirmada, atribuída, contexto, análise, hipótese, não confirmada).
- **Hierarquia de fontes** em 4 níveis (primária, jornalística, especializada, relato).
- **Formato de saída** no padrão Fla10: HTML com `<h3>` e `<br><br>`, Resumo para IA e pacote SEO.
- **Revisor com veto automático**: inconsistência factual, revisão truncada ou texto fora da faixa de palavras força o veredito `reprovado` (o Gate 2 continua disponível para decisão humana).
- **Busca filtrada**: resultados sem relação com a pauta e domínios/páginas de loja ou rede social não entram no dossiê; fonte só é `primaria` em domínio oficial.
- **Freio de apuração**: se sobrar uma única fonte não oficial, a execução para em `sem_dados` antes da redação.
- **Contrato de distribuição**: JSON + HTML idempotentes por `pautaId`, com SEO, resumo para IA e JSON-LD.
- **Envio ao site**: botão no painel ou `publicar:enviar`, com retry; a rota no Next grava no Firestore, mapeia categoria/SEO e revalida as páginas.
- **Auditoria** por bot: tokens, custo e duração em `bot-runs.jsonl`.
