import { chatJSON } from '../lib/llm';
import { consultarDiretrizes } from '../lib/diretrizes';
import { searchKnowledge } from '../lib/rag';
import { pautasSimilares, registrarPauta, type Similar } from '../lib/memoria';
import { track } from '../lib/logger';
import { TriagemSchema } from './schemas';
import { EXEMPLO_TRIAGEM } from './exemplos';
import type { Pauta } from '@newsroom/types';

/** Título praticamente igual: nem chega ao modelo. */
const LIMIAR_DUPLICADO = 0.72;
/** Zona cinzenta: o modelo decide com o score em mãos. */
const LIMIAR_SUSPEITA = 0.35;

/**
 * Produtos diferentes não são duplicados um do outro. Prévia, serviço e
 * pós-jogo do mesmo confronto são peças complementares; reportagem e análise
 * também. Só duas peças do MESMO formato competem pela mesma vaga — foi assim
 * que uma reportagem de 16/11 chegou a bloquear a prévia do Coritiba.
 */
export function momentosDiferentesDoJogo(a: string, b: string): boolean {
  return a !== b;
}

/** Um pós-jogo de outra rodada não é duplicata do jogo desta rodada. */
const JANELA_MESMO_JOGO_DIAS = 4;

const TERMOS_GENERICOS = new Set([
  'flamengo', 'brasileirao', 'campeonato', 'brasileiro', 'serie', 'copa',
  'futebol', 'jogo', 'partida', 'analise', 'empate', 'vitoria', 'derrota',
  'rodada', 'tabela', 'classificacao', 'lideranca', 'titulo', 'temporada',
]);

function normalizarTermo(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * A memória compara títulos por trigrama e dois pós-jogos do Flamengo no
 * Brasileirão ficam parecidos mesmo sendo de adversários e rodadas diferentes.
 * Antes de bloquear, confere se é o mesmo recorte de jogo: data próxima e
 * adversário citado nos dois textos.
 */
export function mesmoRecorteDeJogo(pauta: Pauta, similar: Similar): boolean {
  const formatosDeJogo = new Set(['pos_jogo', 'pre_jogo', 'onde_assistir']);
  if (!formatosDeJogo.has(pauta.formato)) return true;

  const referencia = new Date(pauta.dataCriacao);
  const dataSimilar = new Date(similar.data);
  if (!Number.isNaN(referencia.getTime()) && !Number.isNaN(dataSimilar.getTime())) {
    const dias = Math.abs(referencia.getTime() - dataSimilar.getTime()) / 86_400_000;
    if (dias > JANELA_MESMO_JOGO_DIAS) return false;
  }

  const adversarios = (pauta.termosDeBusca ?? [])
    .map(normalizarTermo)
    .filter((termo) => termo.length > 3 && !TERMOS_GENERICOS.has(termo));
  if (adversarios.length === 0) return true;

  const textoAnterior = normalizarTermo(
    `${similar.titulo} ${similar.subtitulo} ${similar.angulo}`,
  );
  return adversarios.some((termo) => textoAnterior.includes(termo));
}

/**
 * Conferidor — triagem das pautas trazidas pelo Pesquisador 1.
 * Separa as relevantes, aplicando o rubric editorial e a prevenção de redundância.
 */
export async function conferir(pauta: Pauta): Promise<Pauta | null> {
  const inicio = Date.now();

  // Rotina bloqueante: a triagem só começa depois de consultar as regras de
  // pauta, redundância, revisão e confiabilidade do repositório.
  const [publicadas, reservas, diretrizes, similares] = await Promise.all([
    searchKnowledge(pauta.tituloProvisorio, 10, 'memoria/painel-de-pautas.md'),
    searchKnowledge(pauta.tituloProvisorio, 5, 'memoria/projetos-e-pautas-reservadas.md'),
    consultarDiretrizes('conferidor', { completo: true }),
    pautasSimilares(pauta.tituloProvisorio, 5),
  ]);

  // Serviço, prévia e pós-jogo do mesmo jogo são produtos distintos e não
  // entram na comparação entre si. Mesmo formato também não basta: dois
  // pós-jogos de rodadas diferentes são matérias diferentes.
  const comparaveis = similares.filter(
    (s) =>
      !momentosDiferentesDoJogo(pauta.formato, s.formato) &&
      mesmoRecorteDeJogo(pauta, s),
  );
  const ignoradosPorMomento = similares.length - comparaveis.length;
  if (ignoradosPorMomento > 0) {
    console.log(
      `[conferidor] ${ignoradosPorMomento} similar(es) de outro momento/produto/rodada ignorado(s)`,
    );
  }

  const duplicata = comparaveis.find((s) => s.similaridade >= LIMIAR_DUPLICADO);
  if (duplicata) {
    const motivo =
      `Duplicada de "${duplicata.titulo}" (${duplicata.origem}, ` +
      `similaridade ${duplicata.similaridade.toFixed(2)}).`;
    console.log(`[conferidor] pauta rejeitada: ${motivo}`);
    await registrarPauta({
      id: pauta.id,
      titulo: pauta.tituloProvisorio,
      angulo: pauta.angulo,
      formato: pauta.formato,
      estado: 'rejeitada',
      motivo,
    });
    track({
      bot: 'conferidor',
      storyId: pauta.id,
      prompt: pauta.tituloProvisorio,
      entrada: pauta,
      saida: { rejeitado: true, duplicado: true, similares: comparaveis },
      tokensUsados: 0,
      custoUsd: 0,
      duracaoMs: Date.now() - inicio,
      modelo: 'deterministico',
    });
    return null;
  }

  const blocoSimilares = formatarSimilares(comparaveis);

  const { data, tokens, costUsd, model } = await chatJSON({
    schema: TriagemSchema,
    messages: [
      {
        role: 'system',
        content: [
          'Você é o Conferidor da Redação Fla10.',
          'ANTES DE TRIAR, leia integralmente as REGRAS OBRIGATÓRIAS do repositório e a',
          'CHECKLIST DE CONFORMIDADE. Elas prevalecem sobre qualquer atalho de triagem.',
          'Faça a triagem de uma pauta. Aplique o rubric (escala 0 a 10):',
          '- relevancia: interesse público e impacto para o torcedor (10 = máximo)',
          '- atualidade: ainda é notícia? (10 = fresquíssima)',
          '- aprofundamento: existem fontes e dados suficientes? (10 = sim)',
          '- riscoLegal: quanto MENOR melhor (0 = sem risco, 10 = risco alto de difamação/direitos).',
          'Verifique se a pauta é duplicada em relação a publicadas e reservadas.',
          'Há uma lista de registros com similaridade medida (0 a 1).',
          `Acima de ${LIMIAR_SUSPEITA.toFixed(2)} é suspeita; acima de ${LIMIAR_DUPLICADO.toFixed(2)} já foi bloqueada.`,
          'Na faixa de suspeita, compare objeto, pergunta e evidência antes de marcar duplicado.',
          'Pré-jogo, onde_assistir e pós-jogo do MESMO confronto são matérias distintas:',
          'antes do evento o serviço diz onde ver e a prévia explica cenário, desfalques e o que',
          'o jogo vale; depois, o resultado e o que ele mudou.',
          'Serviço (onde assistir) e prévia (pre_jogo) do mesmo jogo NÃO são duplicata: são',
          'peças complementares, com objetos diferentes.',
          'Mesmo time e mesmo adversário não fazem duplicata quando o objeto é outro — placar,',
          'gols e acontecimentos da partida são matéria nova.',
          'Só marque duplicado=true se houver um registro na memória com similaridade medida',
          `igual ou maior que ${LIMIAR_SUSPEITA.toFixed(2)}. Sem esse registro, duplicado=false.`,
          'Ao marcar duplicado=true, informe em duplicadoCom o id do registro que sustenta a',
          'decisão. Sem id válido da lista, a duplicidade é ignorada.',
          'Notas internas e reservas não são publicações: não invente uma matéria publicada.',
          'Critério: diferenciar matérias pelo objeto, pela pergunta e pela evidência.',
          'Exemplo de saída (JSON):\n' + EXEMPLO_TRIAGEM,
          'Responda em JSON.',
        ].join('\n'),
      },
      {
        role: 'user',
        content: [
          `Pauta: ${pauta.tituloProvisorio}`,
          `Ângulo: ${pauta.angulo}`,
          `Formato: ${pauta.formato}`,
          `Editoria: ${pauta.editoria}`,
          '',
          'Publicadas/reservadas semelhantes:',
          publicadas.length ? publicadas.join('\n---\n') : '(nenhuma)',
          '',
          'Memória editorial — registros parecidos (similaridade medida):',
          blocoSimilares,
          '',
          'Reservas:',
          reservas.length ? reservas.join('\n---\n') : '(nenhuma)',
          '',
          'REGRAS OBRIGATÓRIAS DO REPOSITÓRIO — leia antes de decidir:',
          diretrizes.texto,
          '',
          'CHECKLIST DE CONFORMIDADE:',
          diretrizes.checklist,
        ].join('\n'),
      },
    ],
  });

  const riscoAceitavel = data.riscoLegal <= 5;
  // A memória é a fonte autoritativa da duplicidade. O modelo precisa
  // apontar o registro (id) que sustenta a decisão: citar uma matéria que não
  // está entre os similares medidos não pode bloquear uma pauta.
  const registroDuplicado = data.duplicado
    ? comparaveis.find(
        (s) => s.id === data.duplicadoCom && s.similaridade >= LIMIAR_SUSPEITA,
      )
    : undefined;
  const duplicado = Boolean(registroDuplicado);
  if (data.duplicado && !registroDuplicado) {
    console.warn(
      '[conferidor] modelo marcou duplicado sem apontar registro medido; ' +
        'decisão ignorada para não bloquear uma pauta inédita.',
    );
  }
  // A justificativa do modelo dizia "duplicada" mesmo quando o alerta foi
  // ignorado; o Gate 1 precisa mostrar o motivo real da aprovação.
  const justificativa =
    data.duplicado && !registroDuplicado
      ? `${data.justificativa} (Alerta de duplicidade ignorado: o registro apontado não está entre os similares medidos.)`
      : data.justificativa;
  const aprovada = !duplicado && data.relevancia >= 5 && riscoAceitavel;

  if (!aprovada) {
    console.log(
      `[conferidor] pauta rejeitada: ${justificativa} ` +
        `(relevancia=${data.relevancia}, riscoLegal=${data.riscoLegal}, duplicado=${duplicado})`,
    );
    await registrarPauta({
      id: pauta.id,
      titulo: pauta.tituloProvisorio,
      angulo: pauta.angulo,
      formato: pauta.formato,
      estado: 'rejeitada',
      motivo: justificativa,
    });
    track({
      bot: 'conferidor',
      storyId: pauta.id,
      prompt: pauta.tituloProvisorio,
      entrada: pauta,
      saida: { rejeitado: true, ...data, duplicado },
      tokensUsados: tokens,
      custoUsd: costUsd,
      duracaoMs: Date.now() - inicio,
      modelo: model,
    });
    return null;
  }

  const score = Number(
    ((data.relevancia + data.atualidade + data.aprofundamento + (10 - data.riscoLegal)) / 4).toFixed(1),
  );

  const triada: Pauta = {
    ...pauta,
    score,
    prioridade: data.prioridade,
    justificativa,
    estado: 'aprovada',
    ultimaAtualizacao: new Date(),
  };

  await registrarPauta({
    id: pauta.id,
    titulo: pauta.tituloProvisorio,
    angulo: pauta.angulo,
    formato: pauta.formato,
    estado: 'aprovada',
    motivo: justificativa,
  });

  track({
    bot: 'conferidor',
    storyId: pauta.id,
    prompt: pauta.tituloProvisorio,
    entrada: pauta,
    saida: triada,
    tokensUsados: tokens,
    custoUsd: costUsd,
    duracaoMs: Date.now() - inicio,
    modelo: model,
  });

  return triada;
}

function formatarSimilares(similares: Similar[]): string {
  const relevantes = similares.filter((s) => s.similaridade >= LIMIAR_SUSPEITA);
  if (relevantes.length === 0) return '(nenhum registro parecido)';

  return relevantes
    .map((s) => {
      const data = s.data.toISOString().slice(0, 10);
      const rotulo = s.origem === 'publicacao' ? 'publicada' : 'pauta';
      const subtitulo = s.subtitulo ? ` — ${s.subtitulo}` : '';
      return (
        `- ${s.similaridade.toFixed(2)} | id ${s.id} | ${rotulo} ${data} | ${s.titulo}${subtitulo} ` +
        `(${s.formato})`
      );
    })
    .join('\n');
}
