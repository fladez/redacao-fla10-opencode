import { createHash } from 'node:crypto';
import type { FichaTecnica, FormatoMateria, PacotePublicacao, Seo } from './schemas';

export const DESTINO_PADRAO = 'fla10';
export const SITE_PADRAO = 'https://fla10.news';

/**
 * Contrato de entrega para o destino editorial.
 *
 * O pipeline não publica sozinho: ele monta este payload depois da aprovação
 * humana no Gate 2. O destino usa `id` (= `pautaId`) como chave idempotente e
 * `checksum` para detectar alterações no texto.
 */
export interface PayloadPublicacao {
  versao: 1;
  destino: string;
  /** Chave idempotente: republicar a mesma pauta atualiza o mesmo registro. */
  id: string;
  pautaId: string;
  status: 'pronto';
  /** `false` grava como rascunho no destino (pré-visualização), sem aparecer no site. */
  publicar?: boolean;
  slug: string;
  titulo: string;
  subtitulo: string;
  formato: FormatoMateria;
  /** Editoria da pauta (ex.: "Futebol Feminino"), usada para mapear a categoria no destino. */
  editoria?: string;
  corpoHtml: string;
  resumoParaIa: string;
  seo: Seo;
  fichaTecnica?: FichaTecnica;
  creditos: string;
  /** Imagem de capa, quando o pipeline (ou o operador) conseguir indicar uma. */
  imagemUrl?: string | null;
  imagemCredito?: string | null;
  dataApuracao: string;
  aprovadoEm: string | null;
  publicadoEm: string | null;
  urlCanonica: string;
  checksum: string;
}

export interface OpcoesPayload {
  destino?: string;
  site?: string;
  publicar?: boolean;
  editoria?: string | null;
  imagemUrl?: string | null;
  imagemCredito?: string | null;
  aprovadoEm?: Date | string | null;
  publicadoEm?: Date | string | null;
}

function iso(valor?: Date | string | null): string | null {
  if (!valor) return null;
  const data = valor instanceof Date ? valor : new Date(valor);
  return Number.isNaN(data.getTime()) ? null : data.toISOString();
}

function calcularChecksum(partes: string[]): string {
  return createHash('sha256').update(partes.join('\n')).digest('hex');
}

export function montarPayloadPublicacao(
  pacote: PacotePublicacao,
  opcoes: OpcoesPayload = {},
): PayloadPublicacao {
  const dataApuracao = iso(pacote.dataApuracao);
  if (!dataApuracao) throw new Error('Pacote com dataApuracao inválida.');

  const slug = pacote.slug.trim();
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    throw new Error(`Slug inválido para publicação: "${slug}".`);
  }

  const titulo = pacote.titulo.trim();
  const subtitulo = pacote.subtitulo.trim();
  const corpoHtml = pacote.corpo.trim();
  const site = (opcoes.site ?? SITE_PADRAO).replace(/\/+$/, '');

  return {
    versao: 1,
    destino: opcoes.destino ?? DESTINO_PADRAO,
    id: pacote.pautaId,
    pautaId: pacote.pautaId,
    status: 'pronto',
    publicar: opcoes.publicar ?? true,
    slug,
    titulo,
    subtitulo,
    formato: pacote.formato,
    editoria: opcoes.editoria?.trim() || undefined,
    corpoHtml,
    resumoParaIa: pacote.resumoParaIa.trim(),
    seo: pacote.seo,
    fichaTecnica: pacote.fichaTecnica,
    creditos: pacote.creditos,
    imagemUrl: opcoes.imagemUrl?.trim() || null,
    imagemCredito: opcoes.imagemCredito?.trim() || null,
    dataApuracao,
    aprovadoEm: iso(opcoes.aprovadoEm),
    publicadoEm: iso(opcoes.publicadoEm),
    urlCanonica: `${site}/${slug}`,
    checksum: calcularChecksum([
      slug,
      titulo,
      subtitulo,
      corpoHtml,
      opcoes.imagemUrl?.trim() ?? '',
      opcoes.imagemCredito?.trim() ?? '',
    ]),
  };
}

function escaparHtml(texto: string): string {
  return texto
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Documento autônomo para pré-visualização e como fallback de publicação. */
export function renderizarHtmlPublicacao(payload: PayloadPublicacao): string {
  const publicado = payload.publicadoEm ?? payload.aprovadoEm ?? payload.dataApuracao;
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'NewsArticle',
    headline: payload.titulo,
    description: payload.seo.metaDescription,
    datePublished: publicado,
    dateModified: publicado,
    inLanguage: 'pt-BR',
    author: { '@type': 'Organization', name: payload.creditos },
    publisher: { '@type': 'Organization', name: 'Fla10', url: SITE_PADRAO },
    mainEntityOfPage: payload.urlCanonica,
    ...(payload.imagemUrl
      ? {
          image: {
            '@type': 'ImageObject',
            url: payload.imagemUrl,
            ...(payload.imagemCredito ? { creditText: payload.imagemCredito } : {}),
          },
        }
      : {}),
  };

  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escaparHtml(payload.seo.tituloSeo || payload.titulo)} · Fla10</title>
<meta name="description" content="${escaparHtml(payload.seo.metaDescription)}">
<meta name="keywords" content="${escaparHtml([payload.seo.palavraChavePrincipal, ...payload.seo.palavrasChaveSecundarias].join(', '))}">
<link rel="canonical" href="${escaparHtml(payload.urlCanonica)}">
<meta property="og:type" content="article">
<meta property="og:title" content="${escaparHtml(payload.titulo)}">
<meta property="og:description" content="${escaparHtml(payload.seo.metaDescription)}">
<meta property="og:url" content="${escaparHtml(payload.urlCanonica)}">
${payload.imagemUrl ? `<meta property="og:image" content="${escaparHtml(payload.imagemUrl)}">
<meta name="twitter:image" content="${escaparHtml(payload.imagemUrl)}">
` : ''}<meta name="twitter:card" content="summary_large_image">
<script type="application/ld+json">${JSON.stringify(jsonLd)}</script>
<style>
  :root { color-scheme: dark; }
  body { margin: 0; background: #0b0d10; color: #e8e8e8; font: 17px/1.65 system-ui, sans-serif; }
  article { max-width: 760px; margin: 0 auto; padding: 48px 24px 72px; }
  .editoria { color: #2fbf71; font-size: 13px; letter-spacing: .08em; text-transform: uppercase; }
  h1 { font-size: 38px; line-height: 1.15; margin: 8px 0 12px; }
  .subtitulo { font-size: 20px; color: #b8bcc4; margin: 0 0 20px; }
  .creditos { font-size: 13px; color: #8b9099; border-bottom: 1px solid #23262b; padding-bottom: 18px; }
  .corpo h3 { margin-top: 34px; font-size: 23px; }
  .corpo br { content: ""; display: block; margin: 8px 0; }
  .capa { margin: 24px 0 8px; }
  .capa img { width: 100%; height: auto; border-radius: 10px; }
  .capa figcaption { color: #8b9099; font-size: 12px; margin-top: 6px; }
  footer { margin-top: 36px; padding-top: 18px; border-top: 1px solid #23262b; color: #8b9099; font-size: 13px; }
</style>
</head>
<body>
<article>
  <header>
    <p class="editoria">Fla10 · ${escaparHtml(payload.formato)}</p>
    <h1>${escaparHtml(payload.titulo)}</h1>
    <p class="subtitulo">${escaparHtml(payload.subtitulo)}</p>
    <p class="creditos">${escaparHtml(payload.creditos)} · apuração em ${escaparHtml(payload.dataApuracao.slice(0, 10))}</p>
  </header>
  ${payload.imagemUrl ? `<figure class="capa"><img src="${escaparHtml(payload.imagemUrl)}" alt="${escaparHtml(payload.titulo)}">${payload.imagemCredito ? `<figcaption>${escaparHtml(payload.imagemCredito)}</figcaption>` : ''}</figure>` : ''}
  <div class="corpo">${payload.corpoHtml}</div>
  <footer>Publicação gerada pelo pipeline Fla10. ID idempotente: ${escaparHtml(payload.id)}.</footer>
</article>
</body>
</html>
`;
}
