export interface Bloco {
  url: string;
  titulo: string;
  frase: string;
  data?: string;
}

/** Divide um texto em frases curtas o suficiente para servirem de citação. */
export function dividirFrases(texto: string): string[] {
  return limparMarkdown(texto)
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 25);
}

/** Remove marcação Markdown (links, imagens, ênfase) que vem no texto bruto. */
export function limparMarkdown(texto: string): string {
  return texto
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ') // imagens
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1') // links → texto
    .replace(/^\s{0,3}#{1,6}\s*/gm, '') // títulos
    .replace(/[*_`>|]+/g, ' ')
    .replace(/&nbsp;/g, ' ');
}

const NAVEGACAO =
  /ir para o conteúdo|menu principal|pular para|buscar|entrar|criar conta|esqueci|política de privacidade|termos de uso|copyright|todos os direitos|acesse|baixe o aplicativo|ouça|assine|sócio-torcedor|nação experience|flamengtv|diário do ninho|\blogin\b|\bmenu\b/i;

/** Um quote útil sustenta um fato: é longo, substancial e não é texto de navegação. */
export function quoteUtil(quote: string): boolean {
  if (!quote) return false;
  if (quote.length < 40) return false;
  if (quote.split(/\s+/).length < 8) return false;
  if (NAVEGACAO.test(quote)) return false;
  return true;
}

/** Frase de navegação, migalha ou rodapé: não serve de apoio factual. */
export function pareceNavegacao(texto: string): boolean {
  return NAVEGACAO.test(texto);
}
