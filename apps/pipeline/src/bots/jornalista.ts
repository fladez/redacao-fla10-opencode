import { chatJSON } from '../lib/llm';
import { consultarDiretrizes } from '../lib/diretrizes';
import { searchKnowledge } from '../lib/rag';
import { track } from '../lib/logger';
import { FORMATOS, exigenciasDoFormato } from '../lib/formatos';
import { completarFicha } from '../lib/ficha';
import {
  contarPalavras,
  faixaDoDossie,
  fatosNaoAproveitados,
  limparFrasesDePreenchimento,
  normalizarFormatacao,
  verificarRepeticoes,
} from '../lib/checagens';
import { DraftLLMSchema, ExpansaoSchema } from './schemas';
import { EXEMPLO_DRAFT } from './exemplos';
import type { Draft, Dossie, Fato, Pauta } from '@newsroom/types';

function buildHtmlBody(secoes: Array<{ subtitulo?: string; paragrafos: string[] }>): string {
  let html = '';
  for (const secao of secoes) {
    if (secao.subtitulo) {
      html += `<h3>${secao.subtitulo}</h3><br>\n`;
    }
    for (const p of secao.paragrafos) {
      html += `${p}<br><br>\n`;
    }
  }
  return html.trim();
}

function normalizarFato(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Campos que compõem a ficha técnica e não precisam de fato no corpo. */
const DESCRICOES_DE_FICHA =
  /data|horario|estadio|local|cidade|arbitragem|arbitro|competicao|rodada|partida|transmissao|onde assistir/;

/** Número inteiro dentro do texto, sem casar "12" com "120". */
function contemNumero(texto: string, valor: string): boolean {
  if (!valor) return false;
  const escapado = valor.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|\\s)${escapado}(\\s|$)`).test(texto);
}

/**
 * Um dado só entra no prompt se algum fato confirmado tratar do mesmo assunto
 * e citar o mesmo número. Descrição e valor precisam estar no mesmo fato:
 * "Faltas do Flamengo: 12" não é sustentado por "12 vitórias".
 */
function dadoSustentado(
  dado: { descricao: string; valor: string },
  fatos: Fato[],
): boolean {
  const valor = normalizarFato(dado.valor);
  if (!valor) return false;

  const descricao = normalizarFato(dado.descricao);
  if (DESCRICOES_DE_FICHA.test(descricao)) return true;

  const termos = descricao.split(' ').filter((t) => t.length > 3);
  return fatos.some((fato) => {
    const texto = normalizarFato(fato.descricao);
    if (!contemNumero(texto, valor)) return false;
    return termos.every((termo) => texto.includes(termo));
  });
}

/**
 * O apurador às vezes entrega o mesmo fato duas vezes (fontes diferentes). Isso
 * entra no prompt como material novo e volta como repetição no texto.
 */
function fatosUnicos(fatos: Fato[]): Fato[] {
  const vistos = new Set<string>();
  return fatos.filter((fato) => {
    const chave = normalizarFato(fato.descricao);
    if (!chave || vistos.has(chave)) return false;
    vistos.add(chave);
    return true;
  });
}

function contarRepeticoes(corpo: string): number {
  return verificarRepeticoes(corpo).length;
}

type SecaoDraft = { subtitulo?: string; paragrafos: string[] };

/** Aplica a limpeza frase a frase e descarta parágrafos/seções que ficaram vazios. */
function limparSecoes(secoes: SecaoDraft[]): SecaoDraft[] {
  return secoes
    .map((secao) => ({
      ...secao,
      paragrafos: secao.paragrafos
        .map((paragrafo) => limparFrasesDePreenchimento(paragrafo))
        .filter((paragrafo) => paragrafo.length > 0),
    }))
    .filter((secao) => secao.paragrafos.length > 0);
}

/**
 * Trechos literais das fontes que sustentam cada fato. O texto final precisa de
 * detalhe narrativo (como o lance se deu, quem sofreu a falta), e isso está no
 * dossiê — mas o Jornalista só recebia a descrição de uma linha por fato.
 */
function trechosDeApoio(fatos: Fato[], porFato = 300): string[] {
  const trechos: string[] = [];
  for (const fato of fatos) {
    const literal = fato.fontes
      .map((f) => (f.quote ?? '').trim())
      .filter((q) => q.length >= 20)
      .sort((a, b) => b.length - a.length)[0];
    if (literal) trechos.push(literal.slice(0, porFato));
  }
  return trechos;
}

/**
 * Jornalista — escreve a matéria com base no dossiê apurado.
 * O estilo e a estrutura seguem o formato escolhido.
 */
export async function escrever(pauta: Pauta, dossie: Dossie): Promise<Draft> {
  const inicio = Date.now();
  const formato = FORMATOS[pauta.formato];

  // Rotina bloqueante: o Jornalista só recebe o prompt depois de consultar as
  // regras de redação do repositório e o manual do formato escolhido.
  const [diretrizes, exemplos] = await Promise.all([
    consultarDiretrizes('jornalista', { formato: pauta.formato, completo: true }),
    searchKnowledge(`exemplos de matérias no formato ${pauta.formato}`, 3, 'exemplos/pautas/'),
  ]);

  const fatosConfirmados = fatosUnicos(
    dossie.fatos.filter((f) => f.categoria === 'confirmada' || f.categoria === 'contexto'),
  );
  const fatosAtribuidos = fatosUnicos(dossie.fatos.filter((f) => f.categoria === 'atribuida'));

  // Dado apurado sem fato que o sustente não pode entrar no corpo. O filtro
  // antigo só olhava fatos nao_confirmados: "12" de "12 vitórias" liberava
  // "12 faltas" e o texto saía com posse, faltas e escanteios que nenhuma
  // fonte confirmou. Agora o dado precisa de um fato confirmado que trate do
  // mesmo assunto e traga o mesmo número.
  const fatosQueSustentam = dossie.fatos.filter(
    (f) =>
      f.categoria === 'confirmada' ||
      f.categoria === 'contexto' ||
      f.categoria === 'atribuida',
  );
  const dadosUtilizaveis = dossie.dados.filter((dado) =>
    dadoSustentado(dado, fatosQueSustentam),
  );

  const faixa = faixaDoDossie(formato.extensao, dossie);
  const metaPalavras = faixa
    ? `O corpo DEVE ter entre ${faixa.min} e ${faixa.max} palavras. ` +
      `Abaixo de ${faixa.min} palavras o texto é rejeitado na revisão.` +
      (faixa.limitada
        ? ` O dossiê só sustenta esse tamanho: não estique o texto repetindo fatos.`
        : '')
    : '';
  const secoesSugeridas = faixa
    ? Math.max(4, Math.min(6, Math.round(faixa.max / 190)))
    : 0;

  const modeloEscrita = process.env.LLM_MODEL_JORNALISTA;

  const { data, tokens, costUsd, model } = await chatJSON({
    schema: DraftLLMSchema,
    maxTokens: 6000,
    model: modeloEscrita,
    messages: [
      {
        role: 'system',
        content: [
          'Você é o Jornalista da Redação Fla10.',
          `Escreva uma matéria no formato ${pauta.formato}.`,
          'Antes de escrever, leia integralmente as REGRAS OBRIGATÓRIAS do repositório',
          `(formato ${pauta.formato}) e a CHECKLIST DE CONFORMIDADE. Elas prevalecem`,
          'sobre qualquer hábito de escrita. Não comece o texto sem aplicar cada item.',
          'Use EXCLUSIVAMENTE os fatos confirmados e de contexto do dossiê.',
          'Informações atribuídas devem ser identificadas como tais.',
          'Nunca invente fatos, números, declarações ou cenas.',
          'Nunca crie citações, comunicados ou falas entre aspas que não estejam nas citações disponíveis.',
          'Nunca escreva sobre o dossiê, as fontes ou as lacunas da apuração: o leitor quer o fato narrado.',
          'Não escreva "atribuído ao clube", "dado atribuído", "a informação confirmada" nem',
          '"não é necessário atribuir": são marcas da apuração, não do jogo. Se o dado foi',
          'divulgado pelo clube, diga "segundo o clube" ou apenas afirme o fato.',
          'Se alguma informação faltar, omita-a; não comente a ausência nem escreva "o material não informa".',
          'Nunca escreva "informação confirmada", "não há informação confirmada",',
          '"sem antecipar quem" ou "eventuais vagas": isso comenta o que a apuração não sabe.',
          'Se faltar um nome, omita ou diga apenas o fato disponível em frase direta.',
          'Proibido escrever "os dados disponíveis", "o material fornecido" ou "as fontes disponíveis":',
          'fale do clube, da competição e do jogo. Se algo não foi divulgado, diga isso em uma frase',
          'direta sobre o clube ("O Coritiba ainda não divulgou a escalação"), nunca sobre a apuração.',
          'No título e no subtítulo, só prometa "escalação" quando o dossiê trouxer o time completo;',
          'com nomes parciais, escreva "desfalques" ou omita a palavra.',
          ...(pauta.formato === 'onde_assistir'
            ? [
                'Em onde_assistir, canais de TV/streaming aparecem somente no bloco final "Onde assistir"',
                'e na fichaTecnica. O resumoParaIa segue a mesma regra e não nomeia canais.',
              ]
            : []),
          'Use todos os fatos confirmados e de contexto disponíveis.',
          metaPalavras,
          metaPalavras
            ? `Organize em cerca de ${secoesSugeridas} seções; cada uma com 2 parágrafos de 75 a 95 palavras, cada parágrafo com um fato novo.`
            : '',
          'Todo número do texto (placar, minuto, público, renda, pontos) precisa estar em um dos',
          'fatos fornecidos. Não transporte números, estatísticas ou falas que apareçam apenas',
          'nos trechos literais das fontes: os trechos servem para linguagem e cena, não para',
          'acrescentar dado.',
          'Não deduza resultados de outros jogos a partir da tabela ("o vice-líder perdeu").',
          'Só afirme o que está escrito em um dos fatos.',
          'Cada seção acrescenta um eixo novo: não repita a mesma tese com outras palavras.',
          'Quando o assunto for uma conta (pontos, saldo, combinação de resultados), faça o',
          'cálculo uma única vez, na seção própria; as demais seções tratam dos fatos',
          '(campanha, confronto direto, calendário), sem refazer a mesma conta.',
          'Data, horário, estádio e transmissão entram uma vez no serviço e na ficha técnica:',
          'não reabra esses dados em cada seção.',
          'Cite a lista de escalação em uma única seção; nas demais, fale do setor ou da mudança,',
          'sem repetir os nomes.',
          'Apresente cada dado (pontuação, posição, desfalque) uma vez: no fechamento, conclua',
          'sem reafirmar os mesmos números.',
          'Não avalie fase, momento ou favoritismo ("má fase", "em alta", "favorito"):',
          'descreva o que os fatos mostram (resultado, posição, desfalque).',
          'Não escreva ressalvas genéricas ("isso não garante", "não define o resultado",',
          '"a disputa segue aberta", "sem transformar em previsão"): apresente o dado e siga.',
          'Uma ressalva só vale quando a própria condição é notícia (ex.: jogo suspenso).',
          'Não use frase de preenchimento: "o resultado será definido em campo", "a forma como',
          'cada equipe se apresentará será conhecida com a bola rolando", "sem que seja',
          'necessário antecipar", "sem tratar o resultado como consequência". Se o parágrafo',
          'não tem dado novo, ele não existe.',
          'Também não escreva "sem necessidade de antecipar", "não autorizam projetar",',
          '"sem atribuir ao clube", "não deve ser confundido", "sem alterar o dado central",',
          '"compõem o quadro": são comentários sobre o que o texto evita, não sobre o jogo.',
          'O mesmo vale para "sem que o jogo dependa de uma leitura", "não se confunde" e',
          '"o dado não substitui": conclua com o fato, não com a ressalva.',
          'Se um jogador está confirmado como desfalque (fora, suspenso, lesionado, sem viagem),',
          'nunca inclua esse nome em lista de provável escalação, mesmo que outra fonte o',
          'relacione: escreva os demais nomes e diga que a lista é parcial. Um mesmo atleta',
          'não pode aparecer como fora e como provável titular na mesma matéria.',
          'A ausência de escalação confirmada pode ser dita UMA vez, de forma direta',
          '("O Coritiba ainda não divulgou a escalação"); não transforme isso em parágrafo',
          'nem repita a informação em seções diferentes.',
          'Todo parágrafo traz um dado novo; não gaste parágrafo repetindo o anterior.',
          'Nunca transforme o título de uma reportagem-fonte em frase da matéria:',
          'o leitor quer o fato, não a manchete de onde ele veio.',
          'Não repita o mesmo número, a mesma expressão nem a mesma ideia em seções diferentes.',
          'Um dado que aparece em três ou mais seções reprova a matéria: cada seção precisa',
          'de um dado próprio (minutos, histórico, calendário, critério do ranking) e não pode',
          'refazer a mesma conta nem reafirmar a mesma vantagem com outras palavras.',
          'A diferença de pontos é calculada a partir dos pontos do Flamengo e do vice-líder',
          'no dossiê (76 − 73 = 3). Não copie "um ponto de vantagem" de notícia: sem os dois',
          'números no dossiê, não cite a diferença.',
          ...(pauta.formato === 'pos_jogo'
            ? [
                'Em pos_jogo, o corpo narra o jogo: placar, gols com autor e minuto, cartões',
                'e substituições relevantes. Não escreva só o impacto na tabela; pontos,',
                'saldo e probabilidade de título são contexto, não substituem a narração.',
                'Narre TODOS os gols confirmados no dossiê. Se o minuto não estiver no fato,',
                'cite o autor e o momento (antes do intervalo, na etapa final) sem inventar',
                'número; nunca deixe um gol confirmado de fora.',
                'Narre os gols em ordem cronológica, um por vez, e não repita o placar em',
                'cada parágrafo: o leitor acompanha a sequência.',
                'Não descreva o ambiente do estádio (bandeiras, escudos, balões, mosaico)',
                'sem que isso seja notícia; o espaço é do jogo.',
                'Público, invencibilidade e placar aparecem uma vez cada; não volte a eles',
                'em outra seção para preencher parágrafo.',
              ]
            : []),
          ...exigenciasDoFormato(pauta.formato),
          'Em formatos de jogo (onde_assistir, pre_jogo, pos_jogo), a fichaTecnica é',
          'obrigatória: preencha partida, data, estádio e competição com o que o dossiê',
          'sustenta. Nos demais formatos, omita a chave.',
          'Não invente partidas, adversários, datas ou transmissões. Só chame alguém de',
          '"próximo adversário" quando o dossiê trouxer esse jogo com data; havendo mais de',
          'um, fique com o de data mais próxima.',
          'ANTES DE RESPONDER, corte toda frase que fale da apuração, do dossiê, do que',
          'falta ou do que o dado não prova. Exemplos proibidos: "não foi informado",',
          '"sem antecipar", "não define", "não determina", "por si só", "serve como',
          'parâmetro", "não se confunde". Se a frase só explica o que o texto evita, ela',
          'não entra. Prefira omitir a comentar a ausência.',
          'Formatação Fla10: subtítulos internos em <h3>, um <br> após cada </h3>,',
          'e <br><br> ao fim de cada parágrafo do corpo.',
          'Preencha o campo resumoParaIa com 2 a 3 frases; não inclua o resumo no corpo.',
          'Preencha o pacote SEO completo nos campos próprios, fora do corpo.',
          'Responda em JSON com seções (subtitulo opcional + paragrafos).\n' +
          'Exemplo de saída (JSON):\n' +
          EXEMPLO_DRAFT,
        ].join('\n'),
      },
      {
        role: 'user',
        content: [
          `Pauta: ${pauta.tituloProvisorio}`,
          `Ângulo: ${pauta.angulo}`,
          `Formato: ${pauta.formato} — ${formato.descricao}`,
          `Extensão de referência: ${
            faixa?.limitada
              ? `${faixa.min}–${faixa.max} palavras (a extensão editorial do formato é ${
                  formato.extensao ?? 'maior'
                }, mas o dossiê sustenta menos)`
              : (formato.extensao ?? '')
          }`,
          '',
          'REGRAS OBRIGATÓRIAS DO REPOSITÓRIO — leia antes de escrever:',
          diretrizes.texto,
          '',
          'CHECKLIST DE CONFORMIDADE:',
          diretrizes.checklist,
          '',
          'Exemplos de matérias (few-shot):',
          exemplos.length ? exemplos.join('\n---\n') : '(não disponível)',
          '',
          'Fatos confirmados e de contexto:',
          fatosConfirmados.map((f) => `- ${f.descricao}`).join('\n'),
          '',
          'Informações atribuídas (identificar como tais):',
          fatosAtribuidos.map((f) => `- ${f.descricao}`).join('\n'),
          '',
          ...(trechosDeApoio([...fatosConfirmados, ...fatosAtribuidos]).length > 0
            ? [
                'Trechos literais das fontes que sustentam os fatos (verificados):',
                'Use-os para dar o detalhe narrativo — como o lance se deu, quem sofreu a',
                'falta, o contexto da jogada. Não acrescente fato que não esteja na lista acima.',
                ...trechosDeApoio([...fatosConfirmados, ...fatosAtribuidos]),
                '',
              ]
            : []),
          ...(dadosUtilizaveis.length
            ? [
                'Dados apurados (use também para preencher a ficha técnica):',
                dadosUtilizaveis.map((d) => `- ${d.descricao}: ${d.valor} (${d.fonte})`).join('\n'),
                '',
              ]
            : []),
          'Citações disponíveis:',
          dossie.citacoes.join('\n'),
        ].join('\n'),
      },
    ],
  });

  // A limpeza entra antes da checagem de tamanho: se cortar frase de enfeite,
  // a expansão seguinte repõe o volume com fato novo, não com a ressalva.
  let secoes = limparSecoes(data.secoes);
  let tokensTotal = tokens;
  let costTotal = costUsd;
  let modeloFinal = model;

  // Segunda passada: o modelo tende a entregar texto curto mesmo com a faixa no prompt.
  if (faixa) {
    for (let tentativa = 1; tentativa <= 2; tentativa++) {
      const atualHtml = buildHtmlBody(secoes);
      const atual = contarPalavras(atualHtml);
      if (atual >= faixa.min) break;

      // O dossiê pode ter ficado maior que o texto: desenvolver o que não foi
      // usado é o caminho honesto para crescer, em vez de reescrever o já dito.
      const naoUsados = fatosNaoAproveitados(atualHtml, [
        ...fatosConfirmados,
        ...fatosAtribuidos,
      ]);
      const todosOsFatos = [...fatosConfirmados, ...fatosAtribuidos];

      // Sem fato novo, crescer é encher: o modelo desdobrar a mesma tese é
      // exatamente o vício de dossiê magro. O texto fica no que a apuração
      // sustenta e a faixa limitada do Revisor diz o porquê.
      if (naoUsados.length === 0) {
        console.log(
          `[jornalista] texto curto (${atual} palavras) sem fato novo para usar: ` +
            `mantido no limite do dossiê (mínimo ${faixa.min})`,
        );
        break;
      }

      console.log(
        `[jornalista] texto curto (${atual} palavras): expansão ${tentativa} para ${faixa.min}+` +
          (naoUsados.length > 0 ? ` · ${naoUsados.length} fato(s) ainda não usados` : ''),
      );
      try {
        const expansao = await chatJSON({
          schema: ExpansaoSchema,
          maxTokens: 9000,
          model: modeloEscrita,
          messages: [
            {
              role: 'system',
              content: [
                'Você é o Jornalista da Redação Fla10.',
                `O texto tem ${atual} palavras e precisa ter pelo menos ${faixa.min}.`,
                `Faltam ${faixa.min - atual} palavras.`,
                `Devolva apenas parágrafos NOVOS, cada um com 70 a 100 palavras, e o número`,
                `da seção (1 a ${secoes.length}) em que ele entra, no fim da seção.`,
                'Não reescreva as seções existentes: o texto atual é preservado.',
                'Formato: {"adicoes": [{"secao": 3, "paragrafo": "texto do parágrafo novo"}]}.',
                'Cada parágrafo novo precisa trazer um fato que ainda não aparece no texto.',
                'Comece pelos fatos que ainda não aparecem: cada um rende uma passagem nova.',
                'Se todos os fatos já aparecem, desenvolva o mecanismo do lance ou a consequência',
                'competitiva, sem repetir números e sem reafirmar a mesma tese.',
                'Proibido inventar fatos, números, declarações ou cenas novas.',
                'Proibido criar citações, comunicados ou falas entre aspas:',
                'só use citação que já esteja nos fatos fornecidos.',
                'Proibido repetir frases, números ou a mesma tese com outras palavras.',
                'Proibido transformar título de reportagem-fonte em frase do texto.',
                'Proibido escrever sobre o dossiê ou sobre informações ausentes:',
                'narre apenas o que os fatos sustentam.',
                'Proibido comentar o que o dado não prova, o que falta ou o que o texto',
                'evita ("não define", "não determina", "por si só", "sem antecipar").',
                ...(tentativa > 1
                  ? [
                      'A tentativa anterior não acrescentou parágrafos suficientes. Desta vez,',
                      `devolva pelo menos 2 parágrafos, um deles com 90 a 100 palavras, e`,
                      `garanta que o corpo chegue a ${faixa.min} palavras no total.`,
                    ]
                  : []),
              ].join('\n'),
            },
            {
              role: 'user',
              content: [
                'Seções atuais (numere pela ordem):',
                ...secoes.map(
                  (secao, indice) =>
                    `Seção ${indice + 1} — ${secao.subtitulo ?? '(sem subtítulo)'}\n` +
                    secao.paragrafos.map((p) => `  ${p}`).join('\n'),
                ),
                '',
                ...(naoUsados.length > 0
                  ? [
                      'Fatos apurados que ainda não foram usados (desenvolva primeiro):',
                      naoUsados.map((f) => `- ${f.descricao}`).join('\n'),
                      '',
                    ]
                  : []),
                'Fatos disponíveis (use apenas eles):',
                todosOsFatos.map((f) => `- ${f.descricao}`).join('\n'),
                '',
                'Trechos literais das fontes (verificados; use para detalhe, sem fato novo):',
                ...trechosDeApoio(todosOsFatos).slice(0, 8),
              ].join('\n'),
            },
          ],
        });

        tokensTotal += expansao.tokens;
        costTotal += expansao.costUsd;
        modeloFinal = expansao.model;

        const novas = secoes.map((secao) => ({
          ...secao,
          paragrafos: [...secao.paragrafos],
        }));
        for (const adicao of expansao.data.adicoes) {
          const alvo = novas[Math.min(Math.max(adicao.secao, 1), novas.length) - 1];
          const paragrafo = adicao.paragrafo.replace(/\s+/g, ' ').trim();
          if (!alvo || !paragrafo) continue;
          if (alvo.paragrafos.some((p) => normalizarFato(p) === normalizarFato(paragrafo))) {
            continue;
          }
          alvo.paragrafos.push(paragrafo);
        }

        const novasLimpas = limparSecoes(novas);
        const expandido = buildHtmlBody(novasLimpas);
        const palavrasExpandido = contarPalavras(expandido);
        if (palavrasExpandido <= atual) {
          console.log(
            `[jornalista] expansão ${tentativa} descartada: não acrescentou texto`,
          );
          continue;
        }

        // Expandir não pode custar repetição: se o texto novo repete mais que o
        // anterior, a expansão é padding e é descartada.
        if (contarRepeticoes(expandido) > contarRepeticoes(atualHtml)) {
          console.warn('[jornalista] expansão descartada: aumentaria a repetição');
          break;
        }

        console.log(
          `[jornalista] expansão ${tentativa}: ${atual} → ${palavrasExpandido} palavras`,
        );
        secoes = novasLimpas;
      } catch (err) {
        console.warn(`[jornalista] expansão falhou: ${(err as Error).message.slice(0, 120)}`);
        break;
      }
    }
  }

  const corpoFinal = normalizarFormatacao(buildHtmlBody(limparSecoes(secoes)));
  const fichaFinal = ['onde_assistir', 'pre_jogo', 'pos_jogo'].includes(pauta.formato)
    ? completarFicha(data.fichaTecnica, corpoFinal)
    : data.fichaTecnica;

  const draft: Draft = {
    pautaId: pauta.id,
    formato: pauta.formato,
    titulo: data.titulo,
    subtitulo: data.subtitulo,
    corpo: corpoFinal,
    resumoParaIa: data.resumoParaIa,
    seo: data.seo,
    fichaTecnica: fichaFinal,
    citacoes: dossie.citacoes,
    estilo: pauta.formato,
  };

  track({
    bot: 'jornalista',
    storyId: pauta.id,
    prompt: 'escrever matéria',
    entrada: { pauta, dossie },
    saida: draft,
    tokensUsados: tokensTotal,
    custoUsd: costTotal,
    duracaoMs: Date.now() - inicio,
    modelo: modeloFinal,
  });

  return draft;
}
