import { chatJSON } from '../lib/llm';
import { consultarDiretrizes } from '../lib/diretrizes';
import { track } from '../lib/logger';
import { verificarQuotes, fonteForaDaJanela, distanciaFonteDias, quoteSustentaNumeros } from '../lib/verificacao';
import { dominioPrimario } from '../lib/search';
import { normalizarParaBusca } from '../lib/consistencia';
import { CategorizacaoSchema, DivergenciasSchema } from './schemas';
import { EXEMPLO_CATEGORIZACAO } from './exemplos';
import type { Dossie, Fato, Fonte, FormatoMateria } from '@newsroom/types';

const MESES =
  'janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro';

const NUMERO_DO_MES: Record<string, number> = {
  janeiro: 0,
  fevereiro: 1,
  marco: 2,
  abril: 3,
  maio: 4,
  junho: 5,
  julho: 6,
  agosto: 7,
  setembro: 8,
  outubro: 9,
  novembro: 10,
  dezembro: 11,
};

/** Alegação sobre o calendário: não se prova por notícia, só por agenda oficial. */
export const FATO_DE_PROXIMO_JOGO =
  /\b(?:pr[oó]xim[oa]s? (?:jogo|partida|compromisso|advers[aá]rio|desafio|rodada)|enfrentar[áa]|vai enfrentar|enfrenta|encara|joga contra|duelo contra|poder[áa]? (?:recuperar|assumir|ultrapassar)|volta a l[íi]der)\b/i;

export function ehFatoDeProximoJogo(descricao: string): boolean {
  return FATO_DE_PROXIMO_JOGO.test(descricao);
}

/**
 * Fatos que mudam a cada rodada e, por isso, só valem com fonte recente.
 * Série invicta, aproveitamento e posição envelhecem em dias — não em meses.
 */
export const FATOS_VOLATEIS =
  /\b(invict|sem perder|sem sofrer|aproveitamento|s[ée]rie de \d+|h[áa] \d+ jogos)|(?:\bcom \d+ pontos\b)|(?:\b\d+[ºª] (?:lugar|posi[çc][ãa]o))|(?:\b(?:primeir|segund|terceir)[oa] (?:lugar|posi[çc][ãa]o))/i;

/**
 * Página de previsão/prévia: "We say: 3-1", "prediction", "palpite", "odds".
 * É opinião publicada antes do evento — não é resultado nem fato consumado.
 */
export const MARCADOR_DE_PREVISAO =
  /\b(predictions?|preview|we say|palpite|progn[óo]stico|odds|apostas?|betting|possible lineups|probable lineups|team news)\b/i;

export function fonteDePrevisao(fonte: Fonte): boolean {
  const texto = [fonte.titulo, fonte.url, fonte.quote].filter(Boolean).join(' ');
  return MARCADOR_DE_PREVISAO.test(texto);
}

/**
 * Serviço de jogo não é palpite, mesmo quando a matéria que o publica tem
 * "palpite" no título/URL por SEO. A regra anti-previsão existe para não
 * transformar opinião em resultado — não para descartar data, horário, estádio,
 * transmissão ou escalação de um formato que é justamente sobre isso.
 */
const FATO_DE_SERVICO =
  /\b(data|dia|hor[áa]rio|est[áa]dio|local|realizad[ao]s?|ocorrer[aá]|transmiss[ãa]o|transmitid[ao]s?|transmite|canal|tv|streaming|premiere|globo|onde assistir|arbitragem|[áa]rbitro|ingressos|escala[çc][ãa]o|escala[çc]ões|desfalque(s)?|prov[áa]vel|prov[áa]veis|retorno(s)?|suspens[ao]s?|les[ãa]o)\b/i;

/** Fato que afirma resultado de partida: placar, gols, autores, virada. */
export const FATO_DE_RESULTADO =
  /\b(?:venceu|vencer|derrotou|derrotar|bateu|superou|empatou|empate|virou|virada|placar|resultado|gols?|goleada|p[êe]nalti|vit[óo]ria|derrota)\b/i;

export function fatoDeResultado(descricao: string): boolean {
  return FATO_DE_RESULTADO.test(descricao);
}

/**
 * Fato de tabela (pontos, posição, liderança). Depois do jogo, a tabela só
 * vale se a fonte foi publicada depois da partida: a página de classificação
 * de 27/11 ainda mostrava 80 pontos e o empate de 29/11 levou o Flamengo a 81.
 */
export const FATO_DE_TABELA =
  /\b(?:pontos?|posi[çc][ãa]o|tabela|classifica[çc][ãa]o|lideran[çc]a|vice-l[íi]der|saldo de gols|aproveitamento)\b/i;

export function fatoDeTabela(descricao: string): boolean {
  return FATO_DE_TABELA.test(descricao);
}

/**
 * Remove do fato o minuto que o trecho da fonte não sustenta.
 *
 * O modelo de extração às vezes acrescenta "aos 46 minutos" a um gol que a
 * matéria descreve sem minuto. O número não existe no quote, então o fato cai
 * para nao_confirmada e o gol some da matéria — inclusive o gol de empate que
 * fecha a cronologia do pós-jogo. Retirar só o minuto preserva o fato
 * (autor e gol), que é o que a fonte realmente prova.
 */
const MINUTO_NO_FATO =
  /\b(?:aos?|no)\s+(\d{1,3})\s*(?:minutos?|min\.?|'|’)(?:\s+(?:do|da)\s+(?:primeiro|segundo|1º|2º)\s+tempo|\s+(?:do|da)\s+(?:etapa|primeira|segunda))?/gi;

export function removerMinutoNaoSustentado(
  descricao: string,
  quotes: string[],
): string {
  const base = normalizarParaBusca(quotes.join(' '));
  return descricao
    .replace(MINUTO_NO_FATO, (match, numero: string) =>
      new RegExp(`\\b${numero}\\b`).test(base) ? match : '',
    )
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([,.;:])/g, '$1')
    .trim();
}

/** Nomes que aparecem em trechos de gol sem serem o autor. */
const NOMES_SEM_AUTOR = new Set([
  'flamengo', 'coritiba', 'palmeiras', 'brasileirao', 'campeonato', 'estadio',
  'couto', 'pereira', 'curitiba', 'maracana', 'rio', 'janeiro', 'sao', 'paulo',
  'brasil', 'copa', 'libertadores', 'sul', 'americana', 'serie', 'rodada',
]);

const AUTOR_DE_GOL_NO_TRECHO =
  /\b([A-ZÁÉÍÓÚÂÊÔÃÕÇ][a-záéíóúâêôãõç]+(?:\s+[A-ZÁÉÍÓÚÂÊÔÃÕÇ][a-záéíóúâêôãõç]+){0,2})\s+(?:(?:had\s+)?(?:equalised|opened the scoring|scored|put\s+(?:[A-Z][\wÀ-ÿ]+\s+)?ahead|converted)|empatou|abriu o placar|virou|marcou|converteu)\b/g;

function acaoDoGol(verbo: string): string {
  const v = verbo.toLowerCase();
  if (/equalised|empatou/.test(v)) return 'empatou o confronto';
  if (/opened the scoring|abriu o placar/.test(v)) return 'abriu o placar';
  if (/put .*ahead|virou/.test(v)) return 'virou o jogo';
  if (/converted|converteu/.test(v)) return 'converteu a cobrança';
  return 'marcou';
}

/**
 * O modelo de extração às vezes resume dois gols em um fato só. No 2 a 2 do
 * Coritiba, o fato de Josué trouxe o trecho "Josué opened the scoring and
 * Tinga equalised", mas Tinga não virou fato — e o gol de empate sumiu da
 * matéria. O trecho é verificado; aqui só separamos o autor que já está nele.
 */
export function completarGolsDoDossie(dossie: Dossie): number {
  const descricoes = dossie.fatos.map((f) => normalizarParaBusca(f.descricao));
  const novos: Fato[] = [];

  for (const fato of dossie.fatos) {
    if (!fatoDeResultado(fato.descricao)) continue;
    for (const fonte of fato.fontes) {
      const quote = fonte.quote ?? '';
      if (quote.length < 20) continue;
      for (const achado of quote.matchAll(AUTOR_DE_GOL_NO_TRECHO)) {
        const nome = achado[1].trim();
        const chave = normalizarParaBusca(nome);
        if (!chave) continue;
        if (NOMES_SEM_AUTOR.has(chave.split(' ')[0])) continue;
        if (descricoes.some((descricao) => descricao.includes(chave))) continue;

        const descricao = `${nome} ${acaoDoGol(achado[0])}.`;
        descricoes.push(normalizarParaBusca(descricao));
        novos.push({
          descricao,
          categoria: fato.categoria,
          fontes: [fonte],
          score: fato.score,
          divergencias: [],
        });
      }
    }
  }

  if (novos.length > 0) {
    dossie.fatos.push(...novos);
    console.log(
      `[apurador] ${novos.length} gol(s) separado(s) do trecho: ` +
        novos.map((f) => `"${f.descricao}"`).join(', '),
    );
  }
  return novos.length;
}

export interface ContextoApuracao {
  formato?: FormatoMateria;
  /** Início da partida/evento, quando conhecido. */
  inicioEvento?: Date;
}

/**
 * Janela usada quando o início do evento não é conhecido: cobertura de
 * pós-jogo sai poucas horas depois da partida; prévia do dia anterior fica
 * de fora. Configurável para operações que publiquem mais tarde.
 */
function janelaResultadoHoras(): number {
  const bruto = Number(process.env.JANELA_RESULTADO_HORAS);
  return Number.isFinite(bruto) && bruto > 0 ? bruto : 24;
}

/**
 * Início do evento para o fato: data explícita na afirmação ("18 de
 * novembro") ou, sem ela, a janela de pós-jogo contada da referência.
 */
export function inicioDoEvento(
  fato: Fato,
  referencia: Date,
  inicioEvento?: Date,
): Date {
  if (inicioEvento) return inicioEvento;

  const data = dataDaAfirmacao(fato.descricao);
  if (data) {
    const [dia, , mes] = data.split(' ');
    const numeroMes = NUMERO_DO_MES[mes];
    if (numeroMes !== undefined) {
      let inicio = new Date(
        Date.UTC(referencia.getUTCFullYear(), numeroMes, Number(dia)),
      );
      // Fato de dezembro lido em janeiro pertence ao ano anterior.
      if (inicio.getTime() - referencia.getTime() > 30 * 86_400_000) {
        inicio = new Date(
          Date.UTC(referencia.getUTCFullYear() - 1, numeroMes, Number(dia)),
        );
      }
      return inicio;
    }
  }

  return new Date(referencia.getTime() - janelaResultadoHoras() * 3_600_000);
}

/**
 * Data e hora de um evento descritas no próprio fato.
 *
 * Aceita "29 de novembro de 2026, às 16h" e "29/11/2026, às 16h". A hora é
 * opcional; sem ela, usa o início do dia em UTC. O fuso de Brasília (UTC−3)
 * é fixo desde 2019, então 16h local viram 19h UTC.
 */
function dataDoEventoNoFato(texto: string): Date | null {
  const base = normalizarParaBusca(texto);
  const extenso = base.match(
    new RegExp(
      `\\b(\\d{1,2}) de (${MESES}) de (\\d{4})(?:[^\\d]{0,20}(\\d{1,2})h(\\d{2})?)?`,
    ),
  );
  // A normalização troca "/" por espaço; a data numérica precisa do texto cru.
  const numerico = texto.match(
    /\b(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[^\d]{0,20}(\d{1,2})h(\d{2})?)?/,
  );

  let dia: number;
  let mes: number;
  let ano: number;
  let hora: number;
  let minuto: number;

  if (extenso) {
    dia = Number(extenso[1]);
    mes = NUMERO_DO_MES[extenso[2]];
    ano = Number(extenso[3]);
    hora = Number(extenso[4] ?? 0);
    minuto = Number(extenso[5] ?? 0);
  } else if (numerico) {
    dia = Number(numerico[1]);
    mes = Number(numerico[2]) - 1;
    ano = Number(numerico[3]);
    hora = Number(numerico[4] ?? 0);
    minuto = Number(numerico[5] ?? 0);
  } else {
    return null;
  }

  if (mes < 0 || mes > 11 || dia < 1 || dia > 31) return null;
  return new Date(Date.UTC(ano, mes, dia, hora + 3, minuto));
}

/**
 * Início real do evento a partir da ficha do dossiê.
 *
 * Em pós-jogo, `referencia` é a hora da apuração. Usar "referência − 24h"
 * como início da partida rejeita cobertura publicada na madrugada seguinte:
 * no jogo de 29/11 às 16h, a matéria oficial saiu à 0h de 30/11 e ficou 35
 * minutos fora da janela. Quando uma fonte confirma a data e a hora do jogo,
 * esse é o início que vale para todos os fatos de resultado.
 */
export function inicioDoEventoNoDossie(
  dossie: Dossie,
  referencia: Date,
  formato?: FormatoMateria,
): Date | null {
  const limite = 10 * 86_400_000;
  const candidatos: Array<{ data: Date; distancia: number }> = [];

  for (const fato of dossie.fatos) {
    if (!/jogo|partida|confronto|realizad|enfrent/i.test(fato.descricao)) continue;
    const data = dataDoEventoNoFato(fato.descricao);
    if (!data) continue;
    const distancia = Math.abs(data.getTime() - referencia.getTime());
    if (distancia > limite) continue;
    candidatos.push({ data, distancia });
  }

  // O dossiê do pós-jogo também cita o próximo compromisso ("volta a campo na
  // quarta, 2 de dezembro"). Escolher a data mais próxima da apuração pegava
  // esse jogo futuro e tratava toda a cobertura do jogo de 29/11 como anterior
  // ao evento. Em pós-jogo, o início é o jogo já disputado: a data não pode
  // estar depois da referência.
  const passados = candidatos.filter(
    (c) => c.data.getTime() <= referencia.getTime() + 6 * 3_600_000,
  );
  const pool = formato === 'pos_jogo' && passados.length > 0 ? passados : candidatos;
  const melhor = pool.sort((a, b) => a.distancia - b.distancia)[0];
  if (melhor) return melhor.data;

  // Sem ficha com data explícita: a cobertura mais antiga de resultado é um
  // piso confiável para o início do evento. Uma prévia publicada antes do jogo
  // não entra (fonte de previsão), e a cobertura de placar não pode ter saído
  // antes da bola rolar.
  let piso: number | null = null;
  for (const fato of dossie.fatos) {
    if (!fatoDeResultado(fato.descricao)) continue;
    for (const fonte of fato.fontes) {
      if (!fonte.data || fonteDePrevisao(fonte)) continue;
      const data = new Date(fonte.data);
      if (Number.isNaN(data.getTime())) continue;
      if (Math.abs(data.getTime() - referencia.getTime()) > limite) continue;
      if (piso === null || data.getTime() < piso) piso = data.getTime();
    }
  }

  return piso === null ? null : new Date(piso);
}

/**
 * A fonte foi publicada depois do início do evento? Sem data legível não há
 * como provar, mas a ausência também não é prova de erro — não penaliza.
 */
export function fontePublicadaDepois(fonte: Fonte, inicio: Date): boolean {
  const data = fonte.data ? new Date(fonte.data) : null;
  if (!data || Number.isNaN(data.getTime())) return true;
  return data.getTime() >= inicio.getTime();
}

/**
 * Por que o fato não pode ser confirmado pelas fontes atuais.
 * - previsao: todas as fontes são prévia/palpite;
 * - anterior_ao_jogo: em pós-jogo, resultado sem fonte publicada depois do
 *   início da partida.
 */
export function impedimentoParaConfirmar(
  fato: Fato,
  referencia: Date,
  contexto: ContextoApuracao = {},
): 'previsao' | 'anterior_ao_jogo' | null {
  if (fato.fontes.length === 0) return null;

  const servicoDoJogo =
    (contexto.formato === 'pre_jogo' || contexto.formato === 'onde_assistir') &&
    FATO_DE_SERVICO.test(fato.descricao);
  const uteis = fato.fontes.filter(
    (fonte) => servicoDoJogo || !fonteDePrevisao(fonte),
  );
  if (uteis.length === 0) return 'previsao';

  if (
    contexto.formato !== 'pos_jogo' ||
    (!fatoDeResultado(fato.descricao) && !fatoDeTabela(fato.descricao))
  ) {
    return null;
  }

  const inicio = inicioDoEvento(fato, referencia, contexto.inicioEvento);
  return uteis.some((fonte) => fontePublicadaDepois(fonte, inicio))
    ? null
    : 'anterior_ao_jogo';
}

/**
 * Data por extenso citada na afirmação ("18 de novembro"), normalizada.
 * O modelo costuma fundir a agenda com notícia antiga e trocar a data do fato.
 */
export function dataDaAfirmacao(texto: string): string | null {
  const achado = normalizarParaBusca(texto).match(
    new RegExp(`\\b(\\d{1,2}) de (${MESES})\\b`),
  );
  return achado ? `${Number(achado[1])} de ${achado[2]}` : null;
}

/**
 * A data afirmada já passou? Em pauta de pré-jogo, "o jogo será em 30 de maio"
 * lido em novembro é a página do jogo de ida: a data desmente o próprio fato.
 * Um dia de folga cobre jogo à noite e apuração de madrugada.
 */
export function dataAfirmadaNoPassado(descricao: string, referencia: Date): boolean {
  const data = dataDaAfirmacao(descricao);
  if (!data) return false;
  const [dia, , mes] = data.split(' ');
  const numeroMes = NUMERO_DO_MES[mes];
  if (numeroMes === undefined) return false;
  const quando = new Date(Date.UTC(referencia.getUTCFullYear(), numeroMes, Number(dia)));
  return quando.getTime() < referencia.getTime() - 86_400_000;
}

/** A data afirmada aparece no trecho que sustenta o fato? */
export function trechoTemData(trechos: string, data: string): boolean {
  const base = normalizarParaBusca(trechos);
  if (base.includes(data)) return true;

  // O fato escreve "18 de novembro"; a fonte costuma trazer "18/11/2026".
  // Comparar só o texto literal descartava a data verdadeira.
  const achado = data.match(/^(\d{1,2}) de ([a-z]+)$/);
  if (!achado) return false;
  const mes = NUMERO_DO_MES[achado[2]];
  if (mes === undefined) return false;
  const dia = String(Number(achado[1]));
  const mm = String(mes + 1).padStart(2, '0');
  return [`${dia} ${mm}`, `${dia} ${mes + 1}`].some((variante) => base.includes(variante));
}

const FORCA_HIERARQUIA: Record<string, number> = {
  primaria: 3,
  especializada: 2,
  jornalistica: 1,
  relato: 0,
};

/** Força da fonte mais forte do fato (primária > especializada > notícia > relato). */
export function forcaDoFato(fato: Fato): number {
  return Math.max(0, ...fato.fontes.map((f) => FORCA_HIERARQUIA[f.hierarquia] ?? 0));
}

/**
 * Em divergência, vence a fonte mais forte — clube/competição à frente de
 * notícia. O score só desempata dentro da mesma força.
 */
export function escolherVencedora(a: Fato, b: Fato): 'a' | 'b' {
  const forcaA = forcaDoFato(a);
  const forcaB = forcaDoFato(b);
  if (forcaA !== forcaB) return forcaA > forcaB ? 'a' : 'b';
  return a.score >= b.score ? 'a' : 'b';
}

/**
 * Apurador — verifica todas as informações do dossiê.
 * Categoriza as afirmações e resolve divergências, atualizando a pesquisa.
 */
export async function apurar(
  dossie: Dossie,
  referencia: Date = new Date(),
  contexto: ContextoApuracao = {},
): Promise<Dossie> {
  const inicio = Date.now();

  // Antes de verificar quotes e categorizar: um gol que o modelo resumiu
  // dentro do fato de outro autor precisa existir como fato próprio.
  completarGolsDoDossie(dossie);

  // Rotina bloqueante: o Apurador consulta as regras de apuração e os
  // critérios de confiabilidade antes de classificar qualquer fato.
  const [diretrizes, verificacao] = await Promise.all([
    consultarDiretrizes('apurador', { completo: true }),
    verificarQuotes(dossie.fatos),
  ]);

  const foraJanela = dossie.fatos.map((f) => fonteForaDaJanela(f, referencia));

  const verificados = verificacao.filter(Boolean).length;
  const desatualizados = foraJanela.filter(Boolean).length;
  console.log(`[apurador] quotes verificados: ${verificados}/${dossie.fatos.length}`);
  if (desatualizados > 0) {
    console.log(`[apurador] fontes fora da janela temporal: ${desatualizados}/${dossie.fatos.length}`);
  }

  const { data, tokens: t1, costUsd: c1, model: m1 } = await chatJSON({
    schema: CategorizacaoSchema,
    model: process.env.LLM_MODEL_APURADOR,
    maxTokens: 8000,
    messages: [
      {
        role: 'system',
        content: [
          'Você é o Apurador da Redação Fla10.',
          'Antes de classificar, leia integralmente as REGRAS OBRIGATÓRIAS do repositório.',
          'Categorize cada afirmação do dossiê e devolva TODAS, uma a uma, sem omitir nenhuma.',
          'Use o índice do fato conforme a lista fornecida.',
          '- confirmada: fonte confiável apropriada ao fato',
          '- atribuida: fonte identificável, sem confirmação independente',
          '- contexto: fato de fundo verificado e relevante',
          '- analise: interpretação argumentada a partir de fatos',
          '- hipotese: possibilidade explicitamente incerta',
          '- nao_confirmada: não pode ser afirmada como fato',
          'Atribua um score entre 0 e 1 conforme a solidez da evidência.',
          'Afirmação avaliativa (fase, momento, pressão, favoritismo, "em alta") não é',
          'fato verificável: categorize como analise, nunca como confirmada. Só o fato',
          'que a sustenta (resultado, posição, desfalque) pode ser confirmado.',
          'Não confirme o que é apenas relato; não rebaixe um fato sem motivo.',
          'Fato com quote VERIFICADO na fonte pode ser confirmada/atribuida.',
          'Fato com quote NÃO VERIFICADO não pode ser confirmada nem atribuida.',
          'Fonte de previsão ou prévia (prediction, preview, "we say", palpite, prognóstico,',
          'odds, aposta) é opinião publicada antes do evento: não confirma placar, resultado',
          'nem autores.',
          'Em pós-jogo, placar, gols e autores só se confirmam com fonte publicada depois do',
          'início da partida.',
          'sustenta: true somente se o trecho comprovar a afirmação; false se não comprovar.',
          'O trecho precisa conter o dado específico da afirmação (número, autor, time,',
          'minuto). Cabeçalho, resumo genérico do jogo ou menção às equipes não sustentam',
          'público, posse, placar, gol ou autoria.',
          'Fato marcado [FORA DA JANELA TEMPORAL] tem fonte antiga demais: no máximo contexto.',
          'Fato que chama alguém de "próximo adversário" só é confirmada se o trecho trouxer',
          'a data desse jogo. Notícia antiga chama de "próximo" o adversário de rodada já',
          'jogada: sem data no trecho, categorize como nao_confirmada.',
          'Pontuação e posição só são confirmadas se o trecho for da tabela oficial ou',
          'trouxer a rodada a que o número se refere; caso contrário, no máximo contexto.',
          'Exemplo de saída (JSON):\n' + EXEMPLO_CATEGORIZACAO,
        ].join('\n'),
      },
      {
        role: 'user',
        content: [
          'Fatos (afirmação — trecho — verificação):',
          ...dossie.fatos.map((f, i) => {
            const quote = f.fontes.map((x) => x.quote).filter(Boolean).join(' | ');
            const datas = f.fontes
              .map((x) => x.data)
              .filter(Boolean)
              .join(', ');
            return (
              `${i} — afirmação: ${f.descricao}\n` +
              `    trecho: ${quote || '(sem trecho)'} ` +
              `[${verificacao[i] ? 'VERIFICADO' : 'NÃO VERIFICADO'}]` +
              `${datas ? ` · publicado em: ${datas}` : ''}` +
              `${foraJanela[i] ? ' [FORA DA JANELA TEMPORAL]' : ''}`
            );
          }),
          '',
          'REGRAS OBRIGATÓRIAS DO REPOSITÓRIO — leia antes de classificar:',
          diretrizes.texto,
        ].join('\n'),
      },
    ],
  });

  const impedidos = { previsao: 0, anterior_ao_jogo: 0 };
  const semNumeros: string[] = [];
  const minutosRemovidos: string[] = [];
  const eventosPassados: string[] = [];
  const ehPreJogo =
    contexto.formato === 'pre_jogo' || contexto.formato === 'onde_assistir';
  // Pós-jogo apurado horas depois da partida: a ficha do dossiê traz a data e
  // a hora reais. Sem isso, a janela de 24h contada da referência rejeitava
  // cobertura publicada na madrugada seguinte ao jogo.
  const contextoApuracao: ContextoApuracao = {
    ...contexto,
    inicioEvento:
      contexto.inicioEvento ??
      inicioDoEventoNoDossie(dossie, referencia, contexto.formato) ??
      undefined,
  };

  const fatos: Fato[] = dossie.fatos.map((original, indice) => {
    // Fonte só é primária em domínio oficial; site de comércio, agregador ou
    // biografia não pode elevar o fato a "confirmada".
    const fontesAjustadas = original.fontes.map((fonte) =>
      fonte.hierarquia === 'primaria' && !dominioPrimario(fonte.url)
        ? { ...fonte, hierarquia: 'jornalistica' as const }
        : fonte,
    );
    const quotes = fontesAjustadas.map((fonte) => fonte.quote ?? '');
    let descricao = original.descricao;
    let numerosSustentados = quoteSustentaNumeros(descricao, quotes);
    if (!numerosSustentados) {
      const semMinuto = removerMinutoNaoSustentado(descricao, quotes);
      if (semMinuto !== descricao && quoteSustentaNumeros(semMinuto, quotes)) {
        minutosRemovidos.push(descricao);
        descricao = semMinuto;
        numerosSustentados = true;
      }
    }
    if (!numerosSustentados) semNumeros.push(original.descricao);

    const originalAjustado: Fato = {
      ...original,
      descricao,
      fontes: fontesAjustadas,
    };

    // Previsão não é resultado; e pós-jogo exige fonte posterior à partida.
    // O impedimento também bloqueia o resgate pelo quote verificado: o trecho
    // existe na página, mas não prova o que a afirmação diz.
    const impedimento = impedimentoParaConfirmar(
      originalAjustado,
      referencia,
      contextoApuracao,
    );
    // Quote presente na página não basta: os números da afirmação precisam
    // estar no trecho escolhido. O modelo às vezes apoia "público de 45 mil"
    // em um cabeçalho que só diz que houve jogo.
    const verificacaoSustenta =
      verificacao[indice] && impedimento === null && numerosSustentados;

    const categorizado = data.fatos.find((f) => f.indice === indice);
    let categoria: Fato['categoria'] = categorizado?.categoria ?? 'nao_confirmada';
    let score: number = categorizado?.score ?? 0;

    // Regra dura: o trecho precisa estar na fonte e sustentar a afirmação.
    const sustentado = (categorizado?.sustenta ?? false) && numerosSustentados;
    if (!sustentado && (categoria === 'confirmada' || categoria === 'atribuida')) {
      categoria = 'nao_confirmada';
      score = Math.min(score, 0.3);
    }
    if (!verificacaoSustenta && (categoria === 'confirmada' || categoria === 'atribuida')) {
      categoria = 'nao_confirmada';
      score = Math.min(score, 0.3);
    }
    // Quote verificado resgata fato que o modelo marcou como não confirmado.
    if (verificacaoSustenta && categoria === 'nao_confirmada') {
      const padrao = categoriaPorHierarquia(originalAjustado);
      categoria = padrao.categoria === 'nao_confirmada' ? 'atribuida' : padrao.categoria;
      score = Math.max(score, padrao.score);
    }

    // Regra dura: source antiga demais não sustenta o fato como atual.
    if (foraJanela[indice]) {
      if (sustentado && verificacaoSustenta) {
        categoria = 'contexto';
        score = Math.min(score, 0.5);
      } else if (categoria === 'confirmada' || categoria === 'atribuida') {
        categoria = 'nao_confirmada';
        score = Math.min(score, 0.3);
      }
    }

    // Data explícita na afirmação precisa estar no trecho. O modelo funde a
    // agenda com notícia antiga e inventa "18 de novembro" para o adversário
    // errado; sem a data no trecho, o fato não pode ser afirmado.
    const dataAfirmada = dataDaAfirmacao(original.descricao);
    if (dataAfirmada && (categoria === 'confirmada' || categoria === 'atribuida')) {
      const trechos = originalAjustado.fontes.map((f) => f.quote ?? '').join(' ');
      if (!trechoTemData(trechos, dataAfirmada)) {
        categoria = 'nao_confirmada';
        score = Math.min(score, 0.25);
      }
    }

    // Agenda de jogo já disputado: em pré-jogo, "o jogo será em 30 de maio"
    // lido em novembro é a página do jogo de ida, não deste evento.
    if (ehPreJogo && dataAfirmadaNoPassado(original.descricao, referencia)) {
      if (categoria === 'confirmada' || categoria === 'atribuida') {
        categoria = 'nao_confirmada';
        score = Math.min(score, 0.2);
      }
      eventosPassados.push(original.descricao);
    }

    // Número que muda a cada rodada (série, aproveitamento) envelhece em dias:
    // o ranking do ge publicou "12 jogos" em 26/10 e a contagem já era outra.
    const diasFonte = distanciaFonteDias(originalAjustado, referencia);
    if (
      FATOS_VOLATEIS.test(original.descricao) &&
      diasFonte !== null &&
      diasFonte > 7 &&
      (categoria === 'confirmada' || categoria === 'atribuida')
    ) {
      categoria = 'nao_confirmada';
      score = Math.min(score, 0.25);
    }

    // A fonte pode ser verdadeira e ainda assim não provar o fato: previsão
    // publicada antes do jogo e cobertura antiga não confirmam o resultado.
    if (impedimento && (categoria === 'confirmada' || categoria === 'atribuida')) {
      categoria = 'nao_confirmada';
      score = Math.min(score, 0.2);
      impedidos[impedimento] += 1;
    }

    return {
      ...originalAjustado,
      categoria,
      score,
      quoteVerificado: verificacao[indice],
      divergencias: [],
    };
  });

  if (impedidos.previsao > 0) {
    console.log(
      `[apurador] ${impedidos.previsao} fato(s) sem confirmação: fonte de previsão`,
    );
  }
  if (impedidos.anterior_ao_jogo > 0) {
    console.log(
      `[apurador] ${impedidos.anterior_ao_jogo} fato(s) de resultado sem fonte posterior ao jogo`,
    );
  }
  if (eventosPassados.length > 0) {
    console.log(
      `[apurador] ${eventosPassados.length} fato(s) de agenda com data no passado: ` +
        eventosPassados
          .slice(0, 3)
          .map((descricao) => `"${descricao.slice(0, 60)}"`)
          .join(', '),
    );
  }
  if (minutosRemovidos.length > 0) {
    console.log(
      `[apurador] ${minutosRemovidos.length} fato(s) mantido(s) sem o minuto não sustentado: ` +
        minutosRemovidos
          .slice(0, 3)
          .map((descricao) => `"${descricao.slice(0, 60)}"`)
          .join(', '),
    );
  }
  if (semNumeros.length > 0) {
    console.log(
      `[apurador] ${semNumeros.length} fato(s) com número ausente do trecho: ` +
        semNumeros
          .slice(0, 3)
          .map((descricao) => `"${descricao.slice(0, 60)}"`)
          .join(', '),
    );
  }

  const omitidos = dossie.fatos.length - data.fatos.length;
  if (omitidos > 0) {
    console.warn(
      `[apurador] ${omitidos} fato(s) não categorizados pelo modelo; ` +
        'aplicada categorização por hierarquia de fontes.',
    );
  }

  // Calendário não se prova por notícia: a matéria de dias atrás chama de
  // "próximo" o jogo da rodada passada e, fundida com a agenda, produz
  // adversário/data trocados. A exceção é o fato com data absoluta ("29 de
  // novembro"), que o trecho precisa conter — aí o calendário é verificável.
  const semProximo = fatos.filter(
    (f) => !ehFatoDeProximoJogo(f.descricao) || dataDaAfirmacao(f.descricao) !== null,
  );
  if (semProximo.length < fatos.length) {
    console.log(
      `[apurador] ${fatos.length - semProximo.length} fato(s) de "próximo jogo" descartado(s)`,
    );
  }

  const { fatos: resolvidos, divergencias, tokens: t2, costUsd: c2, model: m2 } =
    await detectarEResolverDivergencias(semProximo, diretrizes.checklist);

  const resultado: Dossie = {
    ...dossie,
    fatos: resolvidos,
  };

  track({
    bot: 'apurador',
    storyId: dossie.pautaId,
    prompt: 'apurar dossiê',
    entrada: dossie,
    saida: resultado,
    tokensUsados: t1 + t2,
    custoUsd: c1 + c2,
    duracaoMs: Date.now() - inicio,
    modelo: m2 ?? m1,
  });

  return resultado;
}

type Divergencia = Fato['divergencias'][number];

async function detectarEResolverDivergencias(
  fatos: Fato[],
  checklist: string,
): Promise<{
  fatos: Fato[];
  divergencias: Divergencia[];
  tokens: number;
  costUsd: number;
  model: string;
}> {
  const divergencias: Divergencia[] = [];
  let tokens = 0;
  let costUsd = 0;
  let model =
    process.env.LLM_MODEL_APURADOR ??
    process.env.LLM_MODEL ??
    process.env.OPENAI_MODEL ??
    'gpt-4o-mini';

  if (fatos.length < 2) {
    return { fatos, divergencias, tokens, costUsd, model };
  }

  type RespostaDivergencias = {
    data: { pares: Array<{ a: number; b: number; motivo?: string }> };
    tokens: number;
    costUsd: number;
    model: string;
  };
  let resposta: RespostaDivergencias;
  try {
    resposta = await chatJSON({
      schema: DivergenciasSchema,
      model: process.env.LLM_MODEL_APURADOR,
      maxTokens: 4000,
      messages: [
        {
          role: 'system',
          content: [
            'Você é um apurador. Identifique pares de fatos que divergem sobre o MESMO fato específico',
            '(ex.: placar diferente, data diferente, número contraditório).',
            ...(checklist ? ['Checklist de diretrizes consultadas:', checklist] : []),
            'Não considere divergência fatos que apenas mencionam a mesma equipe ou pessoa.',
            'Retorne os pares pelos índices. Se não houver divergências, retorne lista vazia.',
          ].join('\n'),
        },
        {
          role: 'user',
          content:
            'Fatos (índice — descrição):\n' +
            fatos.map((f, i) => `${i} — ${f.descricao}`).join('\n'),
        },
      ],
    });
  } catch (err) {
    // Falha na comparação não deve derrubar a apuração: segue sem divergências.
    console.warn(`[apurador] divergências não avaliadas: ${(err as Error).message.slice(0, 120)}`);
    return { fatos, divergencias, tokens, costUsd, model };
  }

  const { data } = resposta;
  const t = resposta.tokens;
  const c = resposta.costUsd;
  const m = resposta.model;

  tokens += t;
  costUsd += c;
  model = m;

  const removidos = new Set<number>();
  // Cada divergência pertence só ao fato que venceu; antes ela era copiada
  // para todos os fatos do dossiê.
  const porVencedor = new Map<number, Divergencia[]>();
  const vistas = new Set<string>();

  for (const par of data.pares) {
    const idxA = par.a;
    const idxB = par.b;
    if (idxA === idxB || removidos.has(idxA) || removidos.has(idxB)) continue;

    const a = fatos[idxA];
    const b = fatos[idxB];
    if (!a || !b) continue;

    const idxVencedora =
      escolherVencedora(a, b) === 'a' ? idxA : idxB;
    const idxPerdedora = idxVencedora === idxA ? idxB : idxA;
    const vencedora = fatos[idxVencedora];
    const perdedora = fatos[idxPerdedora];

    const divergencia: Divergencia = {
      versaoA: vencedora.descricao,
      versaoB: perdedora.descricao,
      resolucao:
        'Prevaleceram as fontes de maior confiabilidade: ' +
        (vencedora.fontes.map((f) => f.titulo).join(', ') || 'não informada') +
        '.',
    };

    // O modelo costuma repetir o mesmo par em vários índices: registra uma vez.
    const chave = `${divergencia.versaoA}|${divergencia.versaoB}`;
    if (!vistas.has(chave)) {
      vistas.add(chave);
      divergencias.push(divergencia);
      porVencedor.set(idxVencedora, [...(porVencedor.get(idxVencedora) ?? []), divergencia]);
    }

    // O vencedor mantém a categoria que a própria evidência sustenta: resolver
    // a contradição não transforma fonte antiga ou relato em fato confirmado.
    removidos.add(idxPerdedora);
  }

  const resultantes: Fato[] = [];
  fatos.forEach((fato, indice) => {
    if (removidos.has(indice)) return;
    resultantes.push({ ...fato, divergencias: porVencedor.get(indice) ?? [] });
  });
  return { fatos: resultantes, divergencias, tokens, costUsd, model };
}

function categoriaPorHierarquia(fato: Fato): { categoria: Fato['categoria']; score: number } {
  const hierarquias = fato.fontes.map((f) => f.hierarquia);
  if (hierarquias.length === 0) return { categoria: 'nao_confirmada', score: 0.1 };

  const TodasPrimarias = hierarquias.every((h) => h === 'primaria');
  const soRelatos = hierarquias.every((h) => h === 'relato');
  const soJornalisticas = hierarquias.every(
    (h) => h === 'jornalistica' || h === 'especializada',
  );

  if (TodasPrimarias) return { categoria: 'confirmada', score: 0.95 };
  if (soRelatos) return { categoria: 'nao_confirmada', score: 0.2 };
  if (soJornalisticas) return { categoria: 'atribuida', score: 0.6 };
  return { categoria: 'contexto', score: 0.5 };
}
