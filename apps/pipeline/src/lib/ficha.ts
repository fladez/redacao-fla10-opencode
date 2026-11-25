import type { FichaTecnica } from '@newsroom/types';

const ROTULOS: Record<string, keyof FichaTecnica> = {
  partida: 'partida',
  jogo: 'partida',
  confronto: 'partida',
  data: 'data',
  horario: 'horario',
  estadio: 'estadio',
  local: 'estadio',
  arena: 'estadio',
  competicao: 'competicao',
  campeonato: 'competicao',
  torneio: 'competicao',
  fase: 'fase',
  rodada: 'fase',
  transmissao: 'transmissao',
  'onde assistir': 'transmissao',
  tv: 'transmissao',
  arbitragem: 'arbitragem',
  arbitro: 'arbitragem',
  auxiliares: 'arbitragem',
  publico: 'publico',
  renda: 'renda',
  gols: 'gols',
};

/**
 * Rótulos como aparecem no texto, incluindo acentos. A ordem importa: o
 * alternador casa primeiro os mais longos ("onde assistir" antes de "tv").
 */
const ROTULOS_NO_TEXTO = [
  'onde assistir',
  'arbitragem',
  'auxiliares',
  'competição',
  'competicao',
  'campeonato',
  'transmissão',
  'transmissao',
  'horário',
  'horario',
  'estádio',
  'estadio',
  'público',
  'publico',
  'árbitro',
  'arbitro',
  'partida',
  'confronto',
  'torneio',
  'rodada',
  'gols',
  'renda',
  'local',
  'arena',
  'fase',
  'data',
  'jogo',
  'tv',
];

function normalizarRotulo(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function limparValor(texto: string): string {
  return texto
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s,;:.-]+|[\s,;:.-]+$/g, '')
    .trim();
}

/** Separa a primeira frase (a partida) do restante (competição/rodada). */
function separarAbertura(abertura: string): { partida?: string; competicao?: string } {
  const texto = limparValor(abertura);
  if (!texto) return {};
  const corte = texto.indexOf('. ');
  if (corte < 0) return { partida: texto };
  const partida = limparValor(texto.slice(0, corte));
  const resto = limparValor(texto.slice(corte + 2));
  return { partida, ...(resto ? { competicao: resto } : {}) };
}

/**
 * A ficha técnica costuma fechar o corpo em `<h3>Ficha técnica</h3>` como lista
 * de linhas, mas o modelo também a escreve em prosa corrida ("Flamengo 2 x 1
 * Athletico-PR. Data: 18/11/2026. Estádio: ..."). Ler a seção do próprio texto
 * evita publicar o pacote com a ficha vazia.
 */
export function extrairFichaDoCorpo(corpo: string): FichaTecnica | undefined {
  const marcador = corpo.match(/<h3[^>]*>[^<]*ficha\s*t[eé]cnica[^<]*<\/h3>/i);
  if (!marcador || marcador.index === undefined) return undefined;

  const texto = corpo
    .slice(marcador.index + marcador[0].length)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .trim();
  if (!texto) return undefined;

  // Sem \b: "Árbitro" começa com letra acentuada, que o JavaScript trata como
  // não-palavra e faria o rótulo nunca casar.
  const rotulos = new RegExp(`(${ROTULOS_NO_TEXTO.join('|')})\\s*:`, 'gi');
  const achados = [...texto.matchAll(rotulos)];

  const ficha: FichaTecnica = {};

  if (achados.length === 0) {
    // Sem rótulos, a seção inteira é a ficha ("Coritiba 0 x 2 Flamengo").
    const unica = limparValor(texto.split('\n')[0] ?? '');
    return unica ? { partida: unica } : undefined;
  }

  const abertura = separarAbertura(texto.slice(0, achados[0].index ?? 0));
  if (abertura.partida) ficha.partida = abertura.partida;
  if (abertura.competicao) ficha.competicao = abertura.competicao;

  achados.forEach((achado, indice) => {
    const chave = ROTULOS[normalizarRotulo(achado[1])];
    if (!chave) return;
    const inicio = (achado.index ?? 0) + achado[0].length;
    const fim = achados[indice + 1]?.index ?? texto.length;
    const valor = limparValor(texto.slice(inicio, fim));
    if (!valor) return;

    if (chave === 'arbitragem' && ficha.arbitragem && ficha.arbitragem !== valor) {
      ficha.arbitragem = `${ficha.arbitragem}; ${valor}`;
    } else if (!ficha[chave]) {
      ficha[chave] = valor;
    }
  });

  return Object.values(ficha).some((valor) => valor && valor.trim()) ? ficha : undefined;
}

/**
 * Funde a ficha do modelo com a extraída do corpo. O que o modelo preencheu vence;
 * a seção do texto cobre o que ele deixou em branco.
 */
export function completarFicha(
  ficha: FichaTecnica | undefined,
  corpo: string,
): FichaTecnica | undefined {
  const extraida = extrairFichaDoCorpo(corpo);
  if (!ficha && !extraida) return undefined;

  const limpa: FichaTecnica = {};
  for (const [chave, valor] of Object.entries(ficha ?? {}) as Array<
    [keyof FichaTecnica, string | undefined]
  >) {
    if (valor && valor.trim()) limpa[chave] = valor.trim();
  }

  return { ...(extraida ?? {}), ...limpa };
}
