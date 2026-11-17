// Identificação do confronto no título e do confronto invertido.
//
// O mesmo par de times joga duas vezes por campeonato, com mando trocado. A
// busca por "Palmeiras x Flamengo" traz com frequência a página do jogo de ida
// ("Flamengo x Palmeiras"), que pode ser de meses antes e trazer tabela,
// desfalques e transmissão de outro momento. Em pauta de jogo, esse material
// não serve: o filtro descarta o resultado cujo título/URL anuncia o mando
// invertido.

/** Até quantas palavras do adversário entram nos padrões (nomes compostos). */
const MAX_TOKENS_TIME = 4;

function normalizar(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Padrões do confronto com mando invertido, do mais curto ao mais longo.
 * "Onde assistir Palmeiras x Flamengo" → ["flamengo x palmeiras", ...].
 * Vários formatos cobrem "Athletico-PR" (athletico, athletico pr) e nomes
 * compostos (red, red bull, red bull bragantino).
 */
export function padroesConfrontoInvertido(titulo: string): string[] {
  const texto = normalizar(titulo);
  const padroes: string[] = [];

  const flamengoDepois = texto.match(/^(.*?)\sx\sflamengo\b/);
  if (flamengoDepois) {
    const tokens = flamengoDepois[1].split(' ').filter(Boolean);
    const limite = Math.min(MAX_TOKENS_TIME, tokens.length);
    for (let n = 1; n <= limite; n++) {
      const time = tokens.slice(-n).join(' ');
      if (time.replace(/\s/g, '').length >= 3) padroes.push(`flamengo x ${time}`);
    }
    return padroes;
  }

  const flamengoAntes = texto.match(/\bflamengo\sx\s(.*)$/);
  if (flamengoAntes) {
    const tokens = flamengoAntes[1].split(' ').filter(Boolean);
    const limite = Math.min(MAX_TOKENS_TIME, tokens.length);
    for (let n = 1; n <= limite; n++) {
      const time = tokens.slice(0, n).join(' ');
      if (time.replace(/\s/g, '').length >= 3) padroes.push(`${time} x flamengo`);
    }
  }

  return padroes;
}

/** O resultado fala do jogo de volta (mando invertido)? */
export function resultadoDoConfrontoInvertido(
  titulo: string,
  url: string,
  padroes: string[],
): boolean {
  if (padroes.length === 0) return false;
  const texto = normalizar(`${titulo} ${url}`);
  return padroes.some((padrao) => texto.includes(padrao));
}
