import { chatJSON } from '../lib/llm';
import { consultarDiretrizes } from '../lib/diretrizes';
import { loadKnowledgeFile } from '../lib/knowledge';
import { searchKnowledge } from '../lib/rag';
import { contextoMemoria } from '../lib/memoria';
import { track } from '../lib/logger';
import { searchWeb, nomesProprios } from '../lib/search';
import { datasNoTexto } from '../lib/datas';
import { restricoesNumericasDoTexto } from '../lib/checagens';
import { FORMATOS, formatoSugeridoPeloBriefing } from '../lib/formatos';
import { PautaLLMSchema } from './schemas';
import { EXEMPLO_PAUTA } from './exemplos';
import type { Pauta } from '@newsroom/types';

/**
 * Editor — gerencia o trabalho de todos os bots.
 * A partir do briefing, do painel de pautas e das reservas, define a pauta do dia.
 */
export async function editorPlanejar(briefing: string): Promise<Pauta> {
  const inicio = Date.now();

  // Rotina bloqueante: o Editor consulta identidade, estilo, gestão de pautas,
  // fluxo e prevenção de redundância antes de definir qualquer pauta.
  const [painel, reservas, diretrizes, memoria] = await Promise.all([
    searchKnowledge(briefing, 10, 'memoria/painel-de-pautas.md'),
    loadKnowledgeFile('memoria/projetos-e-pautas-reservadas.md'),
    consultarDiretrizes('editor', { completo: true }),
    contextoMemoria(12),
  ]);

  // O Editor define o ângulo antes de qualquer apuração. Sem uma olhada na
  // notícia da semana, ele enquadra o jogo pelo que era verdade na rodada
  // anterior ("título em jogo") e a pauta inteira nasce desmentida — o
  // Flamengo já havia sido campeão. A busca é por time ("Coritiba notícias"),
  // não pelo confronto: a notícia que muda o enquadramento (título conquistado,
  // permanência garantida) não traz os dois times no título.
  const termosBriefing = [...new Set(nomesProprios(briefing))];
  const [noticiasA, noticiasB, noticiasConfronto] = await Promise.all([
    termosBriefing[0]
      ? searchWeb(`${termosBriefing[0]} notícias`, 8, 7).catch(() => [])
      : Promise.resolve([]),
    termosBriefing[1]
      ? searchWeb(`${termosBriefing[1]} notícias`, 8, 7).catch(() => [])
      : Promise.resolve([]),
    termosBriefing.length >= 2
      ? searchWeb(`${termosBriefing[0]} x ${termosBriefing[1]} notícias`, 8, 7).catch(() => [])
      : Promise.resolve([]),
  ]);
  const vistos = new Set<string>();
  const noticiasRecentes = [...noticiasConfronto, ...noticiasA, ...noticiasB].filter((n) => {
    if (vistos.has(n.url)) return false;
    vistos.add(n.url);
    return true;
  });
  if (noticiasRecentes.length > 0) {
    console.log(
      `[editor] ${noticiasRecentes.length} notícia(s) recente(s) para checar o ângulo: ` +
        noticiasRecentes
          .slice(0, 3)
          .map((n) => n.title)
          .join(' | '),
    );
  }
  const panorama = noticiasRecentes
    .slice(0, 10)
    .map((n) => {
      const data = n.publishedAt ? ` (${n.publishedAt.slice(0, 10)})` : '';
      return `- ${n.title}${data} — ${n.url}`;
    })
    .join('\n');

  const { data, tokens, costUsd, model } = await chatJSON({
    schema: PautaLLMSchema,
    model: process.env.LLM_MODEL_EDITOR,
    messages: [
      {
        role: 'system',
        content: [
          'Você é o Editor da Redação Fla10, responsável por gerenciar o trabalho de todos os bots.',
          'ANTES DE DEFINIR A PAUTA, leia integralmente as REGRAS OBRIGATÓRIAS do',
          'repositório e a CHECKLIST DE CONFORMIDADE. Elas prevalecem sobre o hábito.',
          'A partir do briefing, do painel de pautas e das reservas, defina a pauta mais relevante.',
          'Escolha o formato mais adequado e defina ângulo, o que precisa ser comprovado e as fontes a verificar.',
          'Em "termosDeBusca", liste APENAS nomes próprios do assunto (clubes, competição,',
          'pessoas, rivais): são a base das buscas de apuração. O título provisório é editorial',
          'e costuma não servir de consulta — não use adjetivos, resultados ou frases do briefing.',
          'Formatos disponíveis (escolha pelo pedido do briefing, não pelo exemplo):',
          ...Object.entries(FORMATOS).map(([nome, info]) => `- ${nome}: ${info.descricao}`),
          'Se o briefing pedir "onde assistir", "onde ver" ou "onde acompanhar", o formato é onde_assistir.',
          'Se o briefing descrever jogo já disputado ("como foi", placar, gols, virada), o formato é pos_jogo.',
          'pre_jogo é a prévia do jogo (contexto, momento, escalações); onde_assistir é o serviço (canais, horário, local).',
          'Antes de definir o ângulo, leia as notícias recentes fornecidas. O ângulo não pode',
          'contradizer o fato mais novo: se o título já foi conquistado, não escreva que o time',
          '"busca o título" ou que o jogo "pode decidir"; se o rebaixamento ou a vaga já estão',
          'definidos, não os trate como disputa aberta. Nesse caso, o ângulo da prévia é o que',
          'ainda está em jogo (recordes, posição final, despedidas, briga na tabela do adversário).',
          'Evite duplicar pautas já publicadas ou reservadas.',
          'Responda em JSON, seguindo exatamente estas chaves e tipos:\n' + EXEMPLO_PAUTA,
        ].join('\n'),
      },
      {
        role: 'user',
        content: [
          `Briefing: ${briefing}`,
          '',
          'Notícias recentes sobre o assunto (checar antes de definir o ângulo):',
          panorama || '(nenhuma notícia recente encontrada)',
          '',
          'Pautas publicadas/reservadas relevantes (para evitar duplicação):',
          painel.length ? painel.join('\n---\n') : '(nenhum registro relevante)',
          '',
          'Memória editorial recente (publicações e decisões):',
          memoria || '(vazia)',
          '',
          'REGRAS OBRIGATÓRIAS DO REPOSITÓRIO — leia antes de definir a pauta:',
          diretrizes.texto,
          '',
          'CHECKLIST DE CONFORMIDADE:',
          diretrizes.checklist,
          '',
          'Projetos e pautas reservadas:',
          reservas,
        ].join('\n'),
      },
    ],
  });

  const pauta: Pauta = {
    id: crypto.randomUUID(),
    tituloProvisorio: data.tituloProvisorio,
    dataCriacao: new Date(),
    formato: data.formato,
    editoria: data.editoria,
    angulo: data.angulo,
    termosDeBusca: data.termosDeBusca ?? [],
    // Data do evento citada no briefing ("29/11", "29 de novembro"): a busca
    // por "confronto 29/11/2026" recupera a prévia da semana, que a consulta
    // só com os nomes dos times não distingue do jogo de ida.
    dataAlvo: (() => {
      const agora = new Date();
      const limite = agora.getTime() + 120 * 86_400_000;
      return datasNoTexto(briefing, agora).find(
        (d) =>
          d.getTime() >= new Date(agora.getFullYear(), agora.getMonth(), agora.getDate()).getTime() &&
          d.getTime() <= limite,
      );
    })(),
    oQueComprovar: [
      Array.isArray(data.oQueComprovar)
        ? data.oQueComprovar.join(' ')
        : data.oQueComprovar,
      // O modelo costuma resumir o briefing e perder o número ("duas rodadas"
      // vira "título antecipado"). Carregamos os números explícitos na pauta
      // para que a apuração não os substitua por número diferente de uma fonte.
      restricoesNumericasDoTexto(briefing).length > 0
        ? `Números obrigatórios do briefing: ${restricoesNumericasDoTexto(briefing).join(', ')}.`
        : '',
    ]
      .filter(Boolean)
      .join(' '),
    fontesAVerificar: data.fontesAVerificar ?? [],
    relacaoComPublicadas: [],
    estado: 'aprovada',
    prioridade: data.prioridade ?? 'media',
    ultimaAtualizacao: new Date(),
  };

  // Pedido explícito de serviço vence a classificação do modelo.
  const sugerido = formatoSugeridoPeloBriefing(briefing);
  if (sugerido && pauta.formato !== sugerido) {
    console.log(`[editor] formato ${pauta.formato} → ${sugerido} (pedido explícito no briefing)`);
    pauta.formato = sugerido;
  }

  track({
    bot: 'editor',
    storyId: pauta.id,
    prompt: briefing,
    entrada: { briefing },
    saida: pauta,
    tokensUsados: tokens,
    custoUsd: costUsd,
    duracaoMs: Date.now() - inicio,
    modelo: model,
  });

  return pauta;
}
