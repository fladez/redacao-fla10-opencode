// Sincroniza a base de conhecimento curada a partir do vault da redação.
// Uso: VAULT_PATH=/caminho/do/vault node packages/knowledge-scripts/sync.mjs
import { cp, mkdir, readdir } from 'fs/promises';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const vault = process.env.VAULT_PATH ?? process.argv[2];
if (!vault) {
  console.error('Uso: VAULT_PATH=/caminho/do/vault node packages/knowledge-scripts/sync.mjs');
  process.exit(1);
}

const knowledgeDir = fileURLToPath(new URL('../knowledge/', import.meta.url));

// Arquivos canônicos: [origem no vault, destino na base curada]
const CANONICAL = [
  // Manual editorial
  ['01 - Manual Editorial/Identidade Editorial.md', 'identidade/identidade-editorial.md'],
  ['01 - Manual Editorial/Apuração e Integridade Factual.md', 'manual/apuracao-e-integridade-factual.md'],
  ['01 - Manual Editorial/Estilo e Formatação.md', 'manual/estilo-e-formatacao.md'],
  ['01 - Manual Editorial/SEO e Google Discover.md', 'manual/seo-e-google-discover.md'],
  ['01 - Manual Editorial/Revisão e Controle de Qualidade.md', 'manual/revisao-e-controle-de-qualidade.md'],

  // Operação
  ['02 - Operação/Fluxo de Produção.md', 'operacao/fluxo-de-producao.md'],
  ['02 - Operação/Gestão de Pautas.md', 'operacao/gestao-de-pautas.md'],
  ['02 - Operação/Pesquisa e Fontes.md', 'operacao/pesquisa-e-fontes.md'],
  ['02 - Operação/Prevenção de Redundância Editorial.md', 'operacao/prevencao-de-redundancia.md'],
  ['04 - Distribuição/Redes Sociais e Distribuição.md', 'operacao/redes-sociais-e-distribuicao.md'],
  ['04 - Distribuição/YouTube, Shorts, Reels e TikTok.md', 'operacao/youtube-shorts-reels-tiktok.md'],

  // Fontes
  ['08 - Fontes e Referências/Critérios de Confiabilidade.md', 'fontes/criterios-de-confiabilidade.md'],

  // Sistema
  ['00 - Sistema/Protocolo de Operação da IA.md', 'sistema/protocolo-de-operacao.md'],
  ['00 - Sistema/Registro de Decisões.md', 'sistema/registro-de-decisoes.md'],
  ['00 - Sistema/Log de Atualizações.md', 'sistema/log-de-atualizacoes.md'],
  ['AGENTS.md', 'sistema/agents.md'],
  ['README.md', 'sistema/README.md'],

  // Memória editorial
  ['05 - Memória Editorial/Exemplos de Correções e Padrões de Qualidade.md', 'memoria/exemplos-de-correcoes.md'],
  ['05 - Memória Editorial/Preferências e Correções Recorrentes.md', 'memoria/preferencias-e-correcoes.md'],
  ['05 - Memória Editorial/Registro de Decisões.md', 'memoria/registro-de-decisoes.md'],
  ['06 - Pautas/Painel de Pautas.md', 'memoria/painel-de-pautas.md'],
  ['06 - Pautas/Projetos e Pautas Reservadas.md', 'memoria/projetos-e-pautas-reservadas.md'],

  // Modelos
  ['09 - Modelos/Modelo de Briefing de Pauta.md', 'modelos/briefing-de-pauta.md'],
  ['09 - Modelos/Modelo de Ficha de Apuração.md', 'modelos/ficha-de-apuracao.md'],
  ['09 - Modelos/Modelo de Revisão Editorial.md', 'modelos/revisao-editorial.md'],
  ['09 - Modelos/Modelo de Onde Assistir — padrão do canal (anotado).md', 'modelos/onde-assistir-padrao-canal.md'],
];

// Exemplos de pautas com matéria completa (few-shot para o Jornalista/Revisor)
const EXAMPLES = [
  ['01 - Pesquisas/2026-10-22 - Flamengo vence Fluminense e avança na Copa do Brasil Feminina.md', 'exemplos/pesquisas/flamengo-vence-fluminense-copa-do-brasil-feminina.md'],
  ['06 - Pautas/2026-10-15 - Flamengo x Fluminense - onde assistir Copa do Brasil Feminina.md', 'exemplos/pautas/onde-assistir-copa-do-brasil-feminina.md'],
  ['06 - Pautas/2026-10-18 - Análise jornalística Bahia Flamengo 3 a 0.md', 'exemplos/pautas/analise-jornalistica-bahia-flamengo.md'],
  ['06 - Pautas/2026-10-18 - Depois do Apito - Flamengo vence Bahia.md', 'exemplos/pautas/depois-do-apito-flamengo-vence-bahia.md'],
  ['06 - Pautas/2026-10-15 - Flamengo Sub-20 goleia Criciúma - Copa do Brasil Sub-20.md', 'exemplos/pautas/pos-jogo-sub-20-criciuma.md'],
  ['06 - Pautas/2026-10-29 - Flamengo goleia o Vasco - pós-jogo.md', 'exemplos/pautas/pos-jogo-flamengo-vasco.md'],
  ['06 - Pautas/2026-10-27 - Operário-PR x Flamengo - onde assistir Copa do Brasil Sub-20.md', 'exemplos/pautas/onde-assistir-operario-pr-flamengo.md'],
  ['06 - Pautas/2026-10-24 - Rebeca Andrade tricampeã mundial no salto.md', 'exemplos/pautas/noticia-rebeca-andrade.md'],
  ['06 - Pautas/2026-10-28 - Agustín Rossi chega a 200 jogos pelo Flamengo.md', 'exemplos/pautas/noticia-rossi-200-jogos.md'],
  ['06 - Pautas/2026-10-20 - Flamengo Estudiantes - decisão no Maracanã.md', 'exemplos/pautas/pre-jogo-flamengo-estudiantes.md'],
  ['06 - Pautas/2026-10-25 - Reportagem Fla10 - caso Marcos Rojo e denúncia do Flamengo.md', 'exemplos/pautas/reportagem-caso-marcos-rojo.md'],
  ['06 - Pautas/2026-10-23 - Depois do Apito - Flamengo caiu antes dos pênaltis.md', 'exemplos/pautas/depois-do-apito-flamengo-caiu.md'],
];

function slugify(name) {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\.md$/, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

async function copy(src, dst) {
  const from = join(vault, src);
  const to = join(knowledgeDir, dst);
  await mkdir(dirname(to), { recursive: true });
  await cp(from, to);
  console.log(`  ${dst}`);
}

console.log('Copiando arquivos canônicos...');
for (const [src, dst] of CANONICAL) await copy(src, dst);

console.log('Copiando formatos...');
const formatosDir = join(vault, '03 - Formatos');
for (const file of await readdir(formatosDir)) {
  if (!file.endsWith('.md')) continue;
  await copy(`03 - Formatos/${file}`, `formatos/${slugify(file)}.md`);
}

console.log('Copiando exemplos...');
for (const [src, dst] of EXAMPLES) await copy(src, dst);

console.log('\nBase de conhecimento sincronizada em', knowledgeDir);
