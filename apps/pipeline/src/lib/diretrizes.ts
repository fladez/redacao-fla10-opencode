import { createHash } from 'node:crypto';
import { appendFile, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type { FormatoMateria } from '@newsroom/types';
import { FORMATOS } from './formatos';
import { KNOWLEDGE_DIR } from './knowledge';

/**
 * Consulta obrigatória das diretrizes do repositório.
 *
 * Cada bot declara quais arquivos de `packages/knowledge/` sustentam o seu
 * trabalho. Antes de chamar o modelo, a rotina lê os arquivos, recusa arquivo
 * ausente/vazio, extrai uma checklist e registra a consulta em
 * `apps/pipeline/diretrizes-consultadas.jsonl`.
 *
 * O Jornalista recebe o texto integral das regras de redação do formato
 * escolhido; os demais recebem a checklist. Assim o agente não escreve sem ter
 * recebido as regras — e a auditoria mostra exatamente o que foi consultado.
 */

export type BotNome =
  | 'editor'
  | 'pesquisador1'
  | 'conferidor'
  | 'pesquisador2'
  | 'apurador'
  | 'jornalista'
  | 'revisor';

export interface ArquivoConsultado {
  caminho: string;
  chars: number;
  hash: string;
}

export interface ConsultaDiretrizes {
  bot: BotNome;
  contexto: string;
  arquivos: ArquivoConsultado[];
  hash: string;
  /** Texto para entrar no prompt (integral ou checklist, conforme o bot). */
  texto: string;
  /** Regras curtas extraídas dos arquivos, para conferência rápida. */
  checklist: string;
}

const DIRETRIZES: Record<BotNome, string[]> = {
  editor: [
    'identidade/identidade-editorial.md',
    'manual/estilo-e-formatacao.md',
    'operacao/gestao-de-pautas.md',
    'operacao/fluxo-de-producao.md',
    'operacao/prevencao-de-redundancia.md',
  ],
  pesquisador1: [
    'operacao/pesquisa-e-fontes.md',
    'fontes/criterios-de-confiabilidade.md',
    'operacao/gestao-de-pautas.md',
  ],
  conferidor: [
    'operacao/gestao-de-pautas.md',
    'operacao/prevencao-de-redundancia.md',
    'manual/revisao-e-controle-de-qualidade.md',
    'fontes/criterios-de-confiabilidade.md',
  ],
  pesquisador2: [
    'operacao/pesquisa-e-fontes.md',
    'fontes/criterios-de-confiabilidade.md',
    'manual/apuracao-e-integridade-factual.md',
  ],
  apurador: [
    'manual/apuracao-e-integridade-factual.md',
    'operacao/pesquisa-e-fontes.md',
    'fontes/criterios-de-confiabilidade.md',
  ],
  jornalista: [
    'identidade/identidade-editorial.md',
    'manual/estilo-e-formatacao.md',
    'manual/apuracao-e-integridade-factual.md',
    'manual/revisao-e-controle-de-qualidade.md',
    'manual/seo-e-google-discover.md',
    'operacao/prevencao-de-redundancia.md',
    'memoria/preferencias-e-correcoes.md',
    'memoria/exemplos-de-correcoes.md',
  ],
  revisor: [
    'manual/revisao-e-controle-de-qualidade.md',
    'manual/estilo-e-formatacao.md',
    'manual/apuracao-e-integridade-factual.md',
    'manual/seo-e-google-discover.md',
    'memoria/preferencias-e-correcoes.md',
    'memoria/exemplos-de-correcoes.md',
  ],
};

/**
 * Todos os bots recebem o texto integral. A checklist sozinha perde a nuance
 * das regras ("não confunda X com Y"), e o custo dos manuais é baixo perto do
 * preço de uma matéria escrita fora do padrão.
 */
const RECEBE_TEXTO_INTEGRAL: BotNome[] = [
  'editor',
  'pesquisador1',
  'conferidor',
  'pesquisador2',
  'apurador',
  'jornalista',
  'revisor',
];

/** Permite que testes gravem a auditoria em arquivo temporário. */
const AUDITORIA =
  process.env.DIRETRIZES_AUDITORIA ??
  fileURLToPath(new URL('../../diretrizes-consultadas.jsonl', import.meta.url));

function arquivosDoBot(bot: BotNome, formato?: FormatoMateria): string[] {
  const base = DIRETRIZES[bot];
  if ((bot === 'jornalista' || bot === 'revisor') && formato) {
    const arquivo = FORMATOS[formato]?.arquivo;
    if (!arquivo) {
      throw new Error(`Formato sem arquivo de diretrizes: ${formato}`);
    }
    // O manual do formato vem primeiro: se a checklist for truncada, as regras
    // específicas do produto pedido não podem ser as que sobram de fora.
    return [arquivo, ...base];
  }
  return base;
}

/** Linhas de regra: títulos, itens de lista e numeração. */
function extrairChecklist(conteudos: Array<{ caminho: string; texto: string }>): string {
  const itens: string[] = [];
  const vistos = new Set<string>();

  for (const { caminho, texto } of conteudos) {
    for (const linha of texto.split('\n')) {
      const limpa = linha.trim();
      if (!limpa) continue;
      const ehTitulo = /^#{1,4}\s+/.test(limpa);
      const ehItem = /^(?:[-*]|\d+\.)\s+/.test(limpa);
      if (!ehTitulo && !ehItem) continue;
      const regra = limpa
        .replace(/^#{1,4}\s+/, '')
        .replace(/^(?:[-*]|\d+\.)\s+/, '')
        .replace(/\s+/g, ' ')
        .trim();
      if (regra.length < 12) continue;
      const chave = regra.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      if (vistos.has(chave)) continue;
      vistos.add(chave);
      itens.push(`- ${regra} (${caminho})`);
    }
  }

  return itens.slice(0, 80).join('\n');
}

/**
 * Lê as diretrizes do bot e monta o bloco que entra no prompt.
 *
 * @throws quando um arquivo obrigatório não existe ou está vazio — a rotina é
 * bloqueante de propósito: sem regras, o agente não deve executar.
 */
export async function consultarDiretrizes(
  bot: BotNome,
  opcoes: { formato?: FormatoMateria; completo?: boolean; baseDir?: string } = {},
): Promise<ConsultaDiretrizes> {
  const caminhos = arquivosDoBot(bot, opcoes.formato);
  const base = opcoes.baseDir ?? KNOWLEDGE_DIR;
  const conteudos = await Promise.all(
    caminhos.map(async (caminho) => {
      const texto = await readFile(`${base}/${caminho}`, 'utf8');
      if (!texto.trim()) {
        throw new Error(`Diretriz obrigatória vazia: ${caminho}`);
      }
      return { caminho, texto };
    }),
  );

  const arquivos: ArquivoConsultado[] = conteudos.map(({ caminho, texto }) => ({
    caminho,
    chars: texto.length,
    hash: createHash('sha256').update(texto).digest('hex').slice(0, 16),
  }));

  const hash = createHash('sha256')
    .update(conteudos.map((c) => `${c.caminho}:${c.texto}`).join('\n'))
    .digest('hex')
    .slice(0, 16);

  const checklist = extrairChecklist(conteudos);
  const completo = opcoes.completo ?? RECEBE_TEXTO_INTEGRAL.includes(bot);

  const texto = completo
    ? conteudos
        .map(({ caminho, texto: regras }) => `### ${caminho}\n${regras.trim()}`)
        .join('\n\n')
    : `### Regras-chave (${arquivos.length} arquivo(s) consultado(s))\n${checklist}`;

  const consulta: ConsultaDiretrizes = {
    bot,
    contexto: opcoes.formato ?? 'geral',
    arquivos,
    hash,
    texto,
    checklist,
  };

  await appendFile(
    AUDITORIA,
    JSON.stringify({
      em: new Date().toISOString(),
      bot,
      contexto: consulta.contexto,
      completo,
      hash,
      arquivos,
    }) + '\n',
    'utf8',
  );

  console.log(
    `[diretrizes] ${bot}/${consulta.contexto}: ${arquivos.length} arquivo(s) · ` +
      `${arquivos.reduce((total, a) => total + a.chars, 0)} chars · hash ${hash}`,
  );

  return consulta;
}
