import type { Fonte, HierarquiaFonte } from './schemas';

/**
 * Imagem de capa a partir da fonte primária.
 *
 * O dossiê já guarda as páginas que sustentam os fatos; delas aproveitamos a
 * imagem social (`og:image`/`twitter:image`) para a capa da matéria. O crédito
 * sai do domínio da página, porque esse é o dado verificável: a foto pode ser
 * do clube, de uma agência ou do próprio veículo.
 */
export interface ImagemCapa {
  url: string;
  credito: string;
  /** Página de onde a imagem foi extraída. */
  origem: string;
  hierarquia: HierarquiaFonte;
}

export interface OpcoesImagemCapa {
  /** Tempo máximo de cada requisição. */
  timeoutMs?: number;
  /** Orçamento total da descoberta (todas as páginas). */
  orcamentoMs?: number;
  /** Quantas páginas tentar, no máximo. */
  maxPaginas?: number;
  /**
   * Título/tema da matéria. Quando informado, só aceita páginas cujo título
   * cite um dos nomes próprios do assunto — evita capa de outro clube/partida.
   */
  assunto?: string | null;
}

const PRIORIDADE: Record<HierarquiaFonte, number> = {
  primaria: 0,
  jornalistica: 1,
  especializada: 2,
  relato: 3,
};

const CREDITO_REDE: Record<string, string> = {
  'instagram.com': 'Instagram',
  'x.com': 'X',
  'twitter.com': 'X',
  'facebook.com': 'Facebook',
  'youtube.com': 'YouTube',
  'tiktok.com': 'TikTok',
  'threads.net': 'Threads',
};

/**
 * Páginas que não servem como capa editorial: lojas (foto de produto/autor) e
 * redes sociais (costumam exigir login e devolvem avatar em vez de notícia).
 */
const HOSTS_IGNORADOS = [
  'amazon.',
  'amzn.',
  'mercadolivre.',
  'mercadolibre.',
  'shopee.',
  'aliexpress.',
  'americanas.',
  'magazineluiza.',
  'magalu.',
  'submarino.',
  'casasbahia.',
  'instagram.com',
  'x.com',
  'twitter.com',
  'facebook.com',
  'youtube.com',
  'linkedin.com',
  'tiktok.com',
];

const LARGURA_MINIMA_DECLARADA = 600;

const TAMANHO_MAXIMO_HTML = 400_000;
const TAMANHO_MINIMO_IMAGEM = 6_000;
const VALIDADE_CACHE_MS = 10 * 60_000;

const cache = new Map<string, { valor: ImagemCapa | null; expiraEm: number }>();

function decodificarEntidades(valor: string): string {
  return valor
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_, codigo) => String.fromCodePoint(Number(codigo)));
}

function atributosDaTag(tag: string): Record<string, string> {
  const atributos: Record<string, string> = {};
  const padrao = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
  for (const achado of tag.matchAll(padrao)) {
    atributos[achado[1].toLowerCase()] = decodificarEntidades(achado[2] ?? achado[3] ?? achado[4] ?? '');
  }
  return atributos;
}

/** Extrai as URLs de imagem declaradas pela própria página, em ordem de preferência. */
export function imagensDeclaradas(html: string): string[] {
  const metas = new Map<string, string>();
  for (const achado of html.matchAll(/<meta\b[^>]*>/gi)) {
    const atributos = atributosDaTag(achado[0]);
    const chave = (atributos.property ?? atributos.name ?? '').toLowerCase();
    if (chave && atributos.content) metas.set(chave, atributos.content.trim());
  }

  const largura = Number(metas.get('og:image:width') ?? '0');
  if (largura > 0 && largura < LARGURA_MINIMA_DECLARADA) return [];

  const candidatas = [
    metas.get('og:image:secure_url'),
    metas.get('og:image:url'),
    metas.get('og:image'),
    metas.get('twitter:image'),
    metas.get('twitter:image:src'),
  ];

  for (const achado of html.matchAll(/<link\b[^>]*>/gi)) {
    const atributos = atributosDaTag(achado[0]);
    if ((atributos.rel ?? '').toLowerCase() === 'image_src' && atributos.href) {
      candidatas.push(atributos.href.trim());
    }
  }

  const unicas: string[] = [];
  for (const candidata of candidatas) {
    if (candidata && !unicas.includes(candidata)) unicas.push(candidata);
  }
  return unicas;
}

function paginaIgnorada(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return HOSTS_IGNORADOS.some((dominio) => host === dominio || host.includes(dominio));
  } catch {
    return true;
  }
}

/**
 * Palavras capitalizadas que aparecem em títulos sem identificar o assunto.
 * A lista é aplicada só na extração dos nomes próprios; não filtra o texto.
 */
const PALAVRAS_GENERICAS = new Set([
  'veja', 'vejao', 'como', 'onde', 'assista', 'confira', 'saiba', 'entenda',
  'analise', 'empate', 'vitoria', 'derrota', 'jogo', 'jogos', 'partida',
  'ultima', 'ultimo', 'primeira', 'primeiro', 'segunda', 'segundo', 'terceira',
  'rodada', 'temporada', 'retrospectiva', 'especial', 'exclusivo', 'urgente',
  'brasileirao', 'brasileiro', 'campeonato', 'copa', 'libertadores', 'mundial',
  'serie', 'tabela', 'classificacao', 'noticias', 'noticia', 'futebol',
  'fla10', 'g1', 'ge', 'globo', 'espn', 'lance', 'uol', 'terra', 'folha',
]);

function normalizarTermo(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/** Nomes próprios do assunto (clubes, pessoas, competições específicas). */
function termosDoAssunto(assunto?: string | null): string[] {
  if (!assunto) return [];
  const termos = new Set<string>();
  for (const palavra of assunto.match(/[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ0-9]+/g) ?? []) {
    if (!/^[A-ZÀ-Ý]/.test(palavra)) continue;
    const normalizada = normalizarTermo(palavra);
    if (normalizada.length < 4 || PALAVRAS_GENERICAS.has(normalizada)) continue;
    termos.add(normalizada);
  }
  return [...termos];
}

function tituloCombina(titulo: string | undefined | null, termos: string[]): boolean {
  if (!termos.length) return true;
  if (!titulo) return false;
  const normalizado = normalizarTermo(titulo);
  return termos.some((termo) => normalizado.includes(termo));
}

/**
 * A página declara outro assunto? Só rejeita quando o título social cita um
 * nome próprio diferente do tema — títulos genéricos ("GE", "Futebol") passam.
 */
function tituloDeOutroAssunto(titulo: string | undefined | null, termos: string[]): boolean {
  if (!termos.length || !titulo) return false;
  if (tituloCombina(titulo, termos)) return false;
  return termosDoAssunto(titulo).length > 0;
}

/** Título social declarado pela própria página, para conferir o assunto. */
function tituloSocial(html: string): string | null {
  for (const achado of html.matchAll(/<meta\b[^>]*>/gi)) {
    const atributos = atributosDaTag(achado[0]);
    const chave = (atributos.property ?? atributos.name ?? '').toLowerCase();
    if ((chave === 'og:title' || chave === 'twitter:title') && atributos.content) {
      return atributos.content.trim();
    }
  }
  return null;
}

export function creditoDaFonte(urlPagina: string): string {
  let host: string;
  try {
    host = new URL(urlPagina).hostname.replace(/^www\./, '');
  } catch {
    return 'Reprodução';
  }

  for (const [dominio, nome] of Object.entries(CREDITO_REDE)) {
    if (host === dominio || host.endsWith(`.${dominio}`)) return `Reprodução/${nome}`;
  }
  return `Foto: ${host}`;
}

async function baixarHtml(url: string, timeoutMs: number): Promise<string | null> {
  const resposta = await fetch(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(timeoutMs),
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36',
      Accept: 'text/html,application/xhtml+xml',
      'Accept-Language': 'pt-BR,pt;q=0.9',
    },
  });

  if (!resposta.ok) return null;
  const tipo = (resposta.headers.get('content-type') ?? '').toLowerCase();
  if (tipo && !tipo.includes('html')) return null;
  if (!resposta.body) return null;

  const leitor = resposta.body.getReader();
  const partes: Uint8Array[] = [];
  let total = 0;

  while (total < TAMANHO_MAXIMO_HTML) {
    const { done, value } = await leitor.read();
    if (done) break;
    if (value) {
      partes.push(value);
      total += value.byteLength;
    }
  }
  await leitor.cancel().catch(() => undefined);

  return Buffer.concat(partes.map((parte) => Buffer.from(parte))).toString('utf8');
}

/** Confere que a URL entrega mesmo uma imagem antes de virar capa. */
async function imagemValida(url: string, timeoutMs: number): Promise<boolean> {
  try {
    const cabecalho = await fetch(url, {
      method: 'HEAD',
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; Fla10Bot/1.0)' },
    });

    const tipo = (cabecalho.headers.get('content-type') ?? '').toLowerCase();
    const tamanho = Number(cabecalho.headers.get('content-length') ?? '0');

    if (cabecalho.ok && tipo.startsWith('image/')) {
      if (tipo.includes('svg')) return false;
      if (tamanho > 0 && tamanho < TAMANHO_MINIMO_IMAGEM) return false;
      return true;
    }
  } catch {
    // Alguns CDNs recusam HEAD; cai no teste com GET parcial.
  }

  try {
    const parcial = await fetch(url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; Fla10Bot/1.0)',
        Range: 'bytes=0-2047',
      },
    });

    const tipo = (parcial.headers.get('content-type') ?? '').toLowerCase();
    const aceita = parcial.ok && tipo.startsWith('image/') && !tipo.includes('svg');
    await parcial.body?.cancel().catch(() => undefined);
    return aceita;
  } catch {
    return false;
  }
}

interface Candidato {
  url: string;
  hierarquia: HierarquiaFonte;
  origem: string;
}

function candidatos(fontes: Fonte[], links: string[] = [], termos: string[] = []): Candidato[] {
  const vistos = new Set<string>();
  const lista: Candidato[] = [];

  for (const fonte of fontes) {
    try {
      const normalizada = new URL(fonte.url);
      if (normalizada.protocol !== 'https:') continue;
      normalizada.hash = '';
      const chave = normalizada.toString();
      if (vistos.has(chave) || paginaIgnorada(chave)) continue;
      // Com assunto definido, a página precisa citar um nome próprio do tema:
      // um blog ao vivo da rodada não serve de capa para a partida do Flamengo.
      if (!tituloCombina(fonte.titulo, termos)) continue;
      vistos.add(chave);
      lista.push({ url: chave, hierarquia: fonte.hierarquia, origem: fonte.titulo });
    } catch {
      // URL inválida no dossiê: ignora.
    }
  }

  // Links sem título não permitem conferir o assunto; só entram sem filtro.
  if (!termos.length) {
    for (const link of links) {
      try {
        const normalizada = new URL(link);
        if (normalizada.protocol !== 'https:') continue;
        normalizada.hash = '';
        const chave = normalizada.toString();
        if (vistos.has(chave) || paginaIgnorada(chave)) continue;
        vistos.add(chave);
        lista.push({ url: chave, hierarquia: 'jornalistica', origem: 'link do dossiê' });
      } catch {
        // ignora
      }
    }
  }

  return lista.sort((a, b) => PRIORIDADE[a.hierarquia] - PRIORIDADE[b.hierarquia]);
}

/**
 * Procura a capa nas páginas do dossiê, da fonte primária para baixo.
 * Devolve `null` quando nenhuma página oferece uma imagem utilizável — nesse
 * caso o destino usa a imagem institucional.
 */
export async function descobrirImagemCapa(
  fontes: Fonte[],
  links: string[] = [],
  opcoes: OpcoesImagemCapa = {},
): Promise<ImagemCapa | null> {
  const timeoutMs = opcoes.timeoutMs ?? 6_000;
  const orcamentoMs = opcoes.orcamentoMs ?? 15_000;
  const maxPaginas = opcoes.maxPaginas ?? 5;

  const termos = termosDoAssunto(opcoes.assunto);
  const lista = candidatos(fontes, links, termos).slice(0, maxPaginas);
  if (!lista.length) return null;

  const chave = `${termos.join(',')}|${lista.map((item) => item.url).join('|')}`;
  const agora = Date.now();
  const emCache = cache.get(chave);
  if (emCache && emCache.expiraEm > agora) return emCache.valor;

  const limite = agora + orcamentoMs;
  let resultado: ImagemCapa | null = null;

  for (const pagina of lista) {
    if (Date.now() >= limite) break;

    try {
      const html = await baixarHtml(pagina.url, Math.min(timeoutMs, limite - Date.now()));
      if (!html) continue;

      // Mesmo que o título do dossiê combine, a página pode ser de outro jogo.
      const tituloPagina = tituloSocial(html);
      if (tituloDeOutroAssunto(tituloPagina, termos)) continue;

      for (const declarada of imagensDeclaradas(html).slice(0, 3)) {
        if (Date.now() >= limite) break;

        let imagem: URL;
        try {
          imagem = new URL(declarada, pagina.url);
        } catch {
          continue;
        }
        if (imagem.protocol !== 'https:') continue;

        const valida = await imagemValida(imagem.toString(), Math.min(4_000, limite - Date.now()));
        if (!valida) continue;

        resultado = {
          url: imagem.toString(),
          credito: creditoDaFonte(pagina.url),
          origem: pagina.origem,
          hierarquia: pagina.hierarquia,
        };
        break;
      }
    } catch {
      // Página fora do ar, bloqueio ou HTML estranho: tenta a próxima.
    }

    if (resultado) break;
  }

  if (cache.size > 200) cache.clear();
  cache.set(chave, { valor: resultado, expiraEm: Date.now() + VALIDADE_CACHE_MS });

  return resultado;
}
