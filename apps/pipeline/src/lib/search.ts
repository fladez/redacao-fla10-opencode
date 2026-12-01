export interface SearchResult {
  title: string;
  url: string;
  snippet: string;
  publishedAt?: string;
  source: string;
  /** Texto integral do artigo, quando o provedor já o entrega. */
  rawContent?: string;
}

const STOPWORDS = new Set([
  'a', 'o', 'e', 'de', 'do', 'da', 'dos', 'das', 'para', 'com', 'que', 'como', 'não', 'na', 'no',
  'nas', 'nos', 'em', 'um', 'uma', 'uns', 'umas', 'os', 'as', 'se', 'por', 'mais', 'foi', 'ser',
  'tem', 'sua', 'seu', 'suas', 'seus', 'ao', 'aos', 'à', 'às', 'entre', 'sobre', 'após', 'antes',
  'sem', 'até', 'também', 'ainda', 'pode', 'podem', 'deve', 'devem', 'quando', 'onde', 'qual',
  'quais', 'isso', 'isto', 'esse', 'essa', 'este', 'esta', 'ele', 'ela', 'eles', 'elas', 'meu',
  'minha', 'nosso', 'nossa', 'the', 'for', 'and', 'with',
]);

/** Extrai palavras-chave relevantes para uma busca. */
export function extrairPalavrasChave(texto: string, limite = 6): string {
  const palavras = texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 3 && !STOPWORDS.has(w));

  return [...new Set(palavras)].slice(0, limite).join(' ');
}

/**
 * Palavras de abertura de manchete não são termo de busca: poluem a consulta
 * e derrubam a cobertura do confronto.
 */
const PALAVRAS_EDITORIAIS = new Set([
  'analise', 'analises', 'apos', 'como', 'por', 'sobre', 'titulo', 'vitoria',
  'derrota', 'volta', 'passo', 'rumo', 'final', 'vez', 'jogo', 'partida',
  'torcida', 'impacto', 'reta', 'disputa', 'rodada', 'proxima', 'ultima',
  'hoje', 'agora', 'assim', 'entenda', 'veja', 'saiba', 'entenda', 'desde',
  'melhores', 'momentos', 'onde', 'quando', 'porque', 'diante', 'contra',
]);

/**
 * Nomes próprios de um texto: clubes, competições, pessoas e rivais.
 * É a base de consulta da apuração, porque o título provisório é editorial
 * ("Flamengo dá passo decisivo rumo ao título") e não recupera a cobertura do
 * confronto nem entrevistas.
 */
export function nomesProprios(texto: string, limite = 12): string[] {
  const encontrados = texto.match(/[A-ZÀ-Þ][\wÀ-ÿ-]*/g) ?? [];
  return [...new Set(
    encontrados.filter(
      (t) =>
        t.length >= 2 &&
        !PALAVRAS_EDITORIAIS.has(t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()),
    ),
  )].slice(0, limite);
}

export const DOMINIOS_EXCLUIDOS = [
  'wikipedia.org',
  'facebook.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'youtube.com',
  'tiktok.com',
  'linkedin.com',
  'pinterest.com',
  'threads.com',
  'threads.net',
  'tumblr.com',
  'reddit.com',
  't.co',
  // Lojas e catálogos não são fonte de notícia.
  'amazon.com',
  'amazon.com.br',
  'goodreads.com',
  'mercadolivre.com.br',
  'shopee.com.br',
  'ebay.com',
  'americanas.com.br',
  'magazineluiza.com.br',
  // Casa de aposta, odds e comparador de prognóstico: publicam número de
  // tabela sem apuração jornalística e já trouxeram pontuação divergente.
  'wincomparator.com',
  'oddspedia.com',
  'oddsportal.com',
  'fanduel.com',
  // Portal de prognóstico em inglês: número de campanha e "precisa vencer
  // para ser campeão" publicado antes do título ser decidido. Não é apuração.
  'forebet.com',
  'predictlix.com',
  // Página de placar/agregador (não é a prévia do veículo): campanha e
  // desfalque vêm em frases soltas, sem hierarquia para sustentar o fato.
  'foxsports.com',
  'foxsports.com.br',
  'futbol24.com',
  'kalshi.com',
  'bet365.com',
  'betano.com',
  'betano.bet.br',
  'sportingbet.com',
  'betfair.com',
  'superbet.com',
  'superbet.bet.br',
  'estrelabet.com',
  '1xbet.com',
  'pinnacle.com',
  // Simulador de escalação e agregador de placar: serviço automático, sem texto.
  'mylineups.app',
  'flashscore.com',
  'flashscore.com.br',
  'sofascore.com',
  'ogol.com.br',
  // Sites de placar/boato de baixa apuração citados na operação.
  'golmob.com',
  'sofutebol.com.br',
];

/** Domínios oficiais que podem sustentar uma fonte primária. */
const DOMINIOS_PRIMARIOS = [
  'flamengo.com.br',
  'cbf.com.br',
  'conmebol.com',
  'fifa.com',
  'uefa.com',
  'premierleague.com',
  'laliga.com',
  'seriea.it',
  'bundesliga.com',
  'ligue1.com',
  'nba.com',
  'lnb.com.br',
];

export function dominioPrimario(url: string): boolean {
  try {
    const host = new URL(url).hostname.replace(/^www\./, '');
    return DOMINIOS_PRIMARIOS.some((d) => host === d || host.endsWith(`.${d}`));
  } catch {
    return false;
  }
}

function normalizarBusca(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Descarta resultados que não compartilham termos com a consulta.
 * Evita que páginas fora do assunto (lojas, biografias, outro esporte)
 * entrem no dossiê quando o provedor de busca erra o alvo.
 */
export function filtrarRelevantes(
  resultados: SearchResult[],
  consulta: string,
): SearchResult[] {
  const termos = [...new Set(normalizarBusca(consulta).split(' ').filter((t) => t.length > 3))];
  if (termos.length === 0) return resultados;

  const minimo = Math.min(2, termos.length);
  return resultados.filter((r) => {
    const alvo = normalizarBusca(`${r.title} ${r.url} ${r.snippet ?? ''}`);
    let comuns = 0;
    for (const termo of termos) {
      if (alvo.includes(termo)) comuns++;
    }
    return comuns >= minimo;
  });
}

/** Homepages, redes sociais e arquivos não servem de apoio para fatos. */
/** Caminhos de loja, catálogo e anúncio: não são matéria jornalística. */
const CAMINHO_COMERCIO =
  /\/(marketplace|produtos?|lojas?|carrinho|checkout|comprar|anuncios?|classifieds?|catalog|ofertas?)\//i;

/** Rótulos de host típicos de comércio. */
const HOST_COMERCIO = /(^|\.)(shop|store|loja|lojas|marketplace|outlet|bazar)(\.|$)/i;

/**
 * Categoria de base: a página sub-17/sub-20 de Flamengo x Coritiba não é o
 * jogo profissional. O caminho é o único sinal disponível na URL.
 */
const CAMINHO_DE_BASE =
  /\/(sub-?(?:1[5-9]|20|23)|categorias?-de-base|futebol-de-base)\//i;

/** Página de prognóstico não é apuração, mesmo quando traz números. */
const CAMINHO_PRONOSTICO =
  /\/(pronosticos?|prognosticos?|previsoes?|palpites?|odds|apostas?|markets?)\//i;

export function pareceArtigo(url: string): boolean {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\./, '');
    const path = u.pathname.replace(/\/$/, '');
    if (path.length <= 1) return false;
    if (/\.(jpg|jpeg|png|gif|webp|pdf|zip|mp4)$/i.test(path)) return false;
    if (DOMINIOS_EXCLUIDOS.some((d) => host === d || host.endsWith(`.${d}`))) return false;
    if (CAMINHO_COMERCIO.test(`${path}/`)) return false;
    if (HOST_COMERCIO.test(host)) return false;
    if (CAMINHO_DE_BASE.test(`${path}/`)) return false;
    if (CAMINHO_PRONOSTICO.test(`${path}/`)) return false;
    return true;
  } catch {
    return false;
  }
}

/** Janela de notícias (dias) usada na busca. Pautas de análise podem ampliar. */
export function janelaNoticias(): number {
  const bruto = Number(process.env.TAVILY_DAYS);
  return Number.isFinite(bruto) && bruto > 0 ? bruto : 30;
}

// Textos já obtidos na busca: evita rebaixar página e mantém a verificação alinhada ao quote.
const textoCache = new Map<string, string>();

export function lembrarTexto(url: string, texto: string): void {
  if (texto && texto.length > 200) textoCache.set(url, texto);
}

export function textoLembrado(url: string): string | undefined {
  return textoCache.get(url);
}

export interface OpcoesBusca {
  /**
   * `general` alcança páginas de serviço/agenda que o índice de notícias não
   * cobre (ex.: tabela de jogos do clube).
   */
  topico?: 'news' | 'general';
  /** Restringe a busca a domínios oficiais. */
  incluirDominios?: string[];
}

export async function searchWeb(
  query: string,
  maxResults = 10,
  dias = janelaNoticias(),
  opcoes: OpcoesBusca = {},
): Promise<SearchResult[]> {
  const tavilyKey = process.env.TAVILY_API_KEY;
  if (tavilyKey) {
    const topico = opcoes.topico ?? 'news';
    const corpo = {
      api_key: tavilyKey,
      query,
      max_results: maxResults,
      search_depth: 'advanced',
      topic: topico,
      // `days` só vale para notícias; agenda oficial é página estática.
      ...(topico === 'news' ? { days: dias } : {}),
      ...(opcoes.incluirDominios?.length
        ? { include_domains: opcoes.incluirDominios }
        : {}),
      include_raw_content: 'markdown',
      exclude_domains: DOMINIOS_EXCLUIDOS,
    };

    // O pipeline dispara até 14 buscas em paralelo. O provedor devolve 429 em
    // parte delas e o `data.results ?? []` transformava o limite em "nenhuma
    // fonte", derrubando o dossiê inteiro. Repetir com espera resolve o caso
    // transitório sem esconder a falha no log.
    let ultimoErro = '';
    for (let tentativa = 0; tentativa < 3; tentativa++) {
      try {
        const res = await fetch('https://api.tavily.com/search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(corpo),
        });
        if (!res.ok) {
          ultimoErro = `HTTP ${res.status}: ${(await res.text()).slice(0, 120)}`;
          if (res.status === 429 || res.status >= 500) {
            await new Promise((r) => setTimeout(r, 600 * (tentativa + 1)));
            continue;
          }
          break;
        }
        const data = await res.json();
        return (data.results ?? []).map((r: any) => {
          if (r.raw_content) lembrarTexto(r.url, r.raw_content);
          return {
            title: r.title,
            url: r.url,
            snippet: r.content,
            publishedAt: r.published_date,
            source: safeHostname(r.url),
            rawContent: r.raw_content ?? undefined,
          };
        });
      } catch (err) {
        ultimoErro = (err as Error).message;
        await new Promise((r) => setTimeout(r, 600 * (tentativa + 1)));
      }
    }
    console.warn(
      `[busca] "${query}" falhou após 3 tentativas: ${ultimoErro || 'resposta vazia'}`,
    );
    return [];
  }
  return searchBingNews(query, maxResults);
}

function extrairUrlBing(link: string): string {
  const decodificado = link.replace(/&amp;/g, '&');
  const m = decodificado.match(/[?&]url=([^&]+)/);
  return m ? decodeURIComponent(m[1]) : link;
}

export async function searchBingNews(query: string, maxResults = 10): Promise<SearchResult[]> {
  const url = `https://www.bing.com/news/search?q=${encodeURIComponent(query)}&format=rss`;
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  const xml = await res.text();
  const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, maxResults);

  return items.map((m) => {
    const title = decodeXml(m[1].match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? '');
    const linkBruto = decodeXml(m[1].match(/<link>([\s\S]*?)<\/link>/)?.[1] ?? '');
    const link = extrairUrlBing(linkBruto);
    const description = decodeXml(
      m[1].match(/<description>([\s\S]*?)<\/description>/)?.[1] ?? '',
    );

    return {
      title,
      url: link,
      snippet: description.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 300),
      source: safeHostname(link),
    };
  });
}

export async function searchBing(query: string, maxResults = 10): Promise<SearchResult[]> {
  const url = `https://www.bing.com/search?q=${encodeURIComponent(query)}&format=rss`;
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  const xml = await res.text();
  const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, maxResults);

  return items.map((m) => {
    const title = decodeXml(m[1].match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? '');
    const link = decodeXml(m[1].match(/<link>([\s\S]*?)<\/link>/)?.[1] ?? '');
    const description = decodeXml(
      m[1].match(/<description>([\s\S]*?)<\/description>/)?.[1] ?? '',
    );

    return {
      title,
      url: link,
      snippet: description.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 300),
      source: link ? safeHostname(link) : '',
    };
  });
}

/** Extrai o conteúdo principal de uma página, descartando navegação e rodapé. */
export function extrairTexto(html: string): string {
  const limpo = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<nav[\s\S]*?<\/nav>/gi, ' ')
    .replace(/<header[\s\S]*?<\/header>/gi, ' ')
    .replace(/<footer[\s\S]*?<\/footer>/gi, ' ')
    .replace(/<aside[\s\S]*?<\/aside>/gi, ' ')
    .replace(/<form[\s\S]*?<\/form>/gi, ' ');

  const artigo =
    limpo.match(/<article[\s\S]*?<\/article>/i)?.[0] ??
    limpo.match(/<main[\s\S]*?<\/main>/i)?.[0];

  const base = artigo ?? limpo;
  const paragrafos = [...base.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)]
    .map((m) => m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim())
    .filter((p) => p.length > 40);

  if (paragrafos.length > 0) return paragrafos.join('\n');

  return base.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

export async function fetchPage(url: string, maxChars = 4000): Promise<string> {
  try {
    const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
    const html = await res.text();
    return extrairTexto(html).slice(0, maxChars);
  } catch {
    return '';
  }
}

/** Data de publicação declarada pela própria página (JSON-LD ou meta). */
export function dataPublicacaoNoHtml(html: string): string | undefined {
  const candidatos = [
    html.match(/"datePublished"\s*:\s*"([^"]+)"/i)?.[1],
    html.match(
      /<meta[^>]+(?:property|itemprop)=["'](?:article:published_time|datePublished)["'][^>]+content=["']([^"']+)["']/i,
    )?.[1],
    html.match(
      /<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|itemprop)=["'](?:article:published_time|datePublished)["']/i,
    )?.[1],
    html.match(/<time[^>]+itemprop=["']datePublished["'][^>]+datetime=["']([^"']+)["']/i)?.[1],
  ];

  for (const candidato of candidatos) {
    if (!candidato) continue;
    const data = new Date(candidato);
    if (!Number.isNaN(data.getTime())) return candidato;
  }
  return undefined;
}

export async function dataPublicacaoDaPagina(url: string): Promise<string | undefined> {
  try {
    const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
    if (!res.ok) return undefined;
    return dataPublicacaoNoHtml(await res.text());
  } catch {
    return undefined;
  }
}

/** Data embutida no caminho da URL (/{ano}/{mês}/{dia}/...), quando o veículo a usa. */
export function dataNoCaminhoDaUrl(url: string): string | undefined {
  const achado = url.match(/\/(20\d{2})\/(\d{2})\/(\d{2})\//);
  if (!achado) return undefined;
  const data = new Date(Date.UTC(Number(achado[1]), Number(achado[2]) - 1, Number(achado[3])));
  return Number.isNaN(data.getTime()) ? undefined : data.toISOString();
}

/** Duas datas caem no mesmo dia (folga para fuso horário). */
export function datasCoincidem(a: string, b: string, toleranciaDias = 1): boolean {
  const da = new Date(a);
  const db = new Date(b);
  if (Number.isNaN(da.getTime()) || Number.isNaN(db.getTime())) return false;
  return Math.abs(da.getTime() - db.getTime()) <= toleranciaDias * 86_400_000;
}

function safeHostname(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

function decodeXml(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}
