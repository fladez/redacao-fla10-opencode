# Base de Conhecimento — Redação Virtual

Base curada a partir do vault da Redação Fla10 ([fladez/Redacao-Fla10-deepseek](https://github.com/fladez/Redacao-Fla10-deepseek)).
É a fonte que alimenta o RAG dos bots e centraliza as regras editoriais que orientam o pipeline.

## Como atualizar

A fonte canônica é o vault. Para sincronizar:

```bash
VAULT_PATH=/caminho/do/vault node packages/knowledge-scripts/sync.mjs
```

O script copia os arquivos canônicos, os formatos e os exemplos para esta pasta.

## Como semear o RAG

```bash
pnpm --filter @newsroom/knowledge-scripts seed
```

Requer `DATABASE_URL` (PostgreSQL com a extensão `vector`) e `OPENAI_API_KEY`.
Use `pnpm --filter @newsroom/knowledge-scripts seed -- --reset` para recomeçar do zero.

## Mapa: arquivo → bot consumidor

| Arquivo | Bot(es) |
|---|---|
| `identidade/identidade-editorial.md` | Jornalista, Revisor |
| `manual/apuracao-e-integridade-factual.md` | Apurador, Pesquisador 2 |
| `manual/estilo-e-formatacao.md` | Jornalista, Revisor |
| `manual/seo-e-google-discover.md` | Jornalista, Revisor |
| `manual/revisao-e-controle-de-qualidade.md` | Revisor |
| `operacao/fluxo-de-producao.md` | Editor |
| `operacao/gestao-de-pautas.md` | Editor, Conferidor |
| `operacao/pesquisa-e-fontes.md` | Pesquisador 1, Pesquisador 2 |
| `operacao/prevencao-de-redundancia.md` | Conferidor |
| `operacao/redes-sociais-e-distribuicao.md` | (futuro) Divulgação |
| `operacao/youtube-shorts-reels-tiktok.md` | (futuro) Divulgação |
| `fontes/criterios-de-confiabilidade.md` | Apurador, Pesquisador 2 |
| `memoria/painel-de-pautas.md` | Conferidor (deduplicação) |
| `memoria/projetos-e-pautas-reservadas.md` | Conferidor (deduplicação) |
| `memoria/preferencias-e-correcoes.md` | Jornalista, Revisor |
| `memoria/exemplos-de-correcoes.md` | Jornalista, Revisor |
| `modelos/briefing-de-pauta.md` | Editor |
| `modelos/ficha-de-apuracao.md` | Apurador, Pesquisador 2 |
| `modelos/revisao-editorial.md` | Revisor |
| `modelos/onde-assistir-padrao-canal.md` | Jornalista |
| `formatos/*.md` | Jornalista, Revisor |
| `exemplos/pautas/*.md` | Jornalista, Revisor (few-shot) |
| `exemplos/pesquisas/*.md` | Pesquisador 2 |

## Organização

- `identidade/` — missão, voz, princípios.
- `manual/` — regras permanentes de apuração, estilo, SEO e revisão.
- `operacao/` — fluxo, pautas, fontes, redundância, distribuição.
- `fontes/` — critérios de confiabilidade.
- `modelos/` — templates de briefing, ficha e revisão.
- `memoria/` — painel de pautas, preferências, correções, decisões.
- `formatos/` — um arquivo por formato de matéria.
- `exemplos/` — pautas e pesquisas reais (few-shot).
- `sistema/` — protocolos de operação da IA no vault.

## Princípios

- Esta é uma **cópia curada**, não a fonte canônica. A fonte é o vault.
- Não edite os arquivos daqui manualmente; altere no vault e sincronize.
- Ao adicionar um novo documento permanente no vault, inclua-o no `sync.mjs`.
