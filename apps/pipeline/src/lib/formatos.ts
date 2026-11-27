import type { FormatoMateria } from '@newsroom/types';

export interface FormatoInfo {
  arquivo: string;
  descricao: string;
  extensao?: string;
  estrutura: string[];
}

/** Mapa de formatos → arquivo de referência na base de conhecimento. */
export const FORMATOS: Record<FormatoMateria, FormatoInfo> = {
  onde_assistir: {
    arquivo: 'formatos/onde-assistir.md',
    descricao: 'Serviço de jogo: onde, quando e em que contexto a partida será disputada.',
    extensao: '550–650 palavras (demais modalidades)',
    estrutura: [
      'título e subtítulo com confronto, competição e serviço',
      'abertura com data, horário, competição e fase',
      'como chega o Flamengo',
      'como chega o adversário',
      'escalações e arbitragem',
      'onde assistir (canais confirmados)',
      'ficha técnica',
    ],
  },
  pos_jogo: {
    arquivo: 'formatos/pos-jogo.md',
    descricao: 'Resultado e acontecimentos centrais, com consequências imediatas.',
    extensao: '700–800 palavras',
    estrutura: [
      'título com resultado',
      'subtítulo com consequência',
      'lead com placar, competição e explicação factual',
      'cronologia dos momentos decisivos',
      'atuações e decisões relevantes',
      'cenário e próximos compromissos',
      'ficha técnica',
    ],
  },
  pre_jogo: {
    arquivo: 'formatos/pre-jogo.md',
    descricao: 'Preparação e contexto antes do evento.',
    // 700 palavras exigiam enchimento em jogo sem pauta própria (campeão já
    // definido, adversário sem briga): abaixo disso a prévia é honesta.
    extensao: '600–780 palavras',
    estrutura: [
      'título e subtítulo',
      'abertura com contexto e momento das equipes',
      'informações de serviço',
      'desfalques e escalações',
      'análise do confronto',
    ],
  },
  raio_x_tatico: {
    arquivo: 'formatos/raio-x-tatico.md',
    descricao: 'Análise tática aprofundada: estruturas, mecanismos, ajustes e funções.',
    extensao: '900–1.200 palavras',
    estrutura: [
      'título e subtítulo',
      'abertura com a leitura central',
      'estrutura com e sem bola',
      'construção e pressão',
      'transições e ajustes',
      'funções individuais',
      'conclusão',
    ],
  },
  analise_elenco_mercado: {
    arquivo: 'formatos/analise-de-elenco-e-mercado.md',
    descricao: 'Implicações para hierarquia, disponibilidade, escolhas e mercado.',
    extensao: '700–900 palavras',
    estrutura: ['título e subtítulo', 'abertura com a questão', 'contexto do elenco', 'cenário e projeção'],
  },
  analise_treinador: {
    arquivo: 'formatos/analise-de-treinador-e-gestao-de-jogo.md',
    descricao: 'Análise de escolhas técnicas, gestão de jogo e responsabilidades.',
    extensao: '700–900 palavras',
    estrutura: ['título e subtítulo', 'abertura com a tese', 'evidências observáveis', 'interpretação e projeção'],
  },
  reportagem: {
    arquivo: 'formatos/reportagens-fla10.md',
    descricao: 'Reportagem e investigação com apuração documental.',
    // O dossiê de reportagem sustenta ~14 fatos: 2.200 palavras eram um
    // contrato que nunca era cumprido e empurravam o texto para repetição.
    extensao: '900–1.200 palavras',
    estrutura: ['título e subtítulo', 'abertura com a pergunta', 'apuração e evidências', 'contexto', 'conclusão'],
  },
  flamengo_na_historia: {
    arquivo: 'formatos/flamengo-na-historia.md',
    descricao: 'Matéria histórica com documentação e contexto.',
    extensao: '900–1.200 palavras',
    estrutura: ['título e subtítulo', 'abertura com o marco histórico', 'contexto da época', 'fatos e documentos', 'legado'],
  },
  depois_do_apito: {
    arquivo: 'formatos/depois-do-apito.md',
    descricao: 'Crônica pós-jogo assinada pela persona Miguel Sampaio.',
    extensao: '800–1.000 palavras, texto corrido sem subtítulos internos',
    estrutura: ['título', 'abertura com uma imagem ou contradição', 'interpretação autoral', 'memória e cultura', 'fechamento com ideia conclusiva'],
  },
  voz_do_torcedor: {
    arquivo: 'formatos/voz-do-torcedor.md',
    descricao: 'Texto do torcedor, coloquial, distinguindo opinião de fato.',
    extensao: '600–800 palavras',
    estrutura: ['título', 'abertura', 'opinião e argumentos', 'fechamento'],
  },
  galeria_de_arte: {
    arquivo: 'formatos/galeria-de-arte-rubro-negra.md',
    descricao: 'Galeria de imagens com legendas e créditos.',
    estrutura: ['título', 'imagens com legenda e crédito'],
  },
  ultimas_noticias: {
    arquivo: 'formatos/materia-de-ultimas-noticias.md',
    descricao: 'Notícia curta e factual, priorizando o fato e a atualização.',
    extensao: '1.200–1.400 palavras',
    estrutura: ['título', 'subtítulo', 'lead com o fato', 'contexto essencial'],
  },
  cronica: {
    arquivo: 'formatos/depois-do-apito.md',
    descricao: 'Crônica interpretativa com voz autoral.',
    extensao: '800–1.000 palavras',
    estrutura: ['título', 'abertura', 'interpretação', 'fechamento'],
  },
  opiniao: {
    arquivo: 'formatos/voz-do-torcedor.md',
    descricao: 'Artigo de opinião, com argumentação explícita.',
    extensao: '600–800 palavras',
    estrutura: ['título', 'tese', 'argumentos', 'conclusão'],
  },
};

function normalizar(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** O briefing pede o serviço de transmissão de forma explícita? */
const PEDIDOS_DE_SERVICO = [
  /\bonde (?:assistir|ver|acompanhar|passa)\b/,
  /\bassistir ao vivo\b/,
  /\bonde (?:sera|vai ser) (?:transmitid[oa]|exibid[oa])\b/,
];

/**
 * O briefing descreve um jogo já disputado. Placar, "como foi" e "de virada"
 * só aparecem depois da partida; um sinal desses vence a classificação do
 * modelo, que tendia a rotular tudo como reportagem.
 */
const SINAIS_DE_POS_JOGO = [
  /\bcomo foi\b/,
  /\bde virada\b/,
  /\bpos[- ]?jogo\b/,
  /\bficha (?:tecnica|do jogo)\b/,
  /\bmelhores momentos\b/,
  /\bgols? (?:de|do|da|dos|das)\b/,
  /\b\d{1,2}\s*(?:a|x)\s*\d{1,2}\b/,
];

/**
 * Exigências estruturais do formato que não se resumem a tamanho.
 * O modelo tende a cumprir a contagem de palavras e esquecer a composição.
 */
export function exigenciasDoFormato(formato: FormatoMateria): string[] {
  if (formato === 'pos_jogo') {
    return [
      'A abertura traz placar, competição e local.',
      'A cronologia percorre o jogo em ordem, com os gols e os demais lances que os fatos',
      'trouxerem (finalização, defesa, trave, substituição, cartão), cada gol com autor e minuto.',
      'Se o dossiê trouxer citação, use ao menos uma com atribuição nominal.',
      'A consequência competitiva usa só os números do dossiê.',
      'A ficha técnica fecha a matéria.',
    ];
  }
  if (formato === 'onde_assistir' || formato === 'pre_jogo') {
    return [
      'Data, horário, local e transmissão aparecem uma vez, no serviço e na ficha técnica.',
      'O contexto (momento, desfalques, o que o jogo vale) sustenta as seções seguintes.',
    ];
  }
  return [];
}

/**
 * O Editor errava o formato: todo briefing de jogo virava `pre_jogo`, mesmo
 * quando o pedido era o serviço ("onde assistir", "onde ver"). O modelo é
 * orientado no prompt, mas a decisão precisa ser estável — o pedido explícito
 * no briefing vence.
 */
export function formatoSugeridoPeloBriefing(briefing: string): FormatoMateria | null {
  const texto = normalizar(briefing);
  if (PEDIDOS_DE_SERVICO.some((padrao) => padrao.test(texto))) return 'onde_assistir';
  if (SINAIS_DE_POS_JOGO.some((padrao) => padrao.test(texto))) return 'pos_jogo';
  if (/\breportagem\b/.test(texto)) return 'reportagem';
  return null;
}
