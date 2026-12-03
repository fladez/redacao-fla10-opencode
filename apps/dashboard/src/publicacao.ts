import {
  PacotePublicacaoSchema,
  descobrirImagemCapa,
  montarPayloadPublicacao,
  type ImagemCapa,
  type PayloadPublicacao,
} from '@newsroom/types';
import type { Execucao } from './db';

/**
 * Imagem de capa a partir do dossiê da execução.
 *
 * A descoberta é assíncrona (lê as páginas das fontes), por isso o dashboard
 * guarda o resultado em cache por alguns minutos no próprio módulo.
 */
async function capaDaExecucao(execucao: Execucao): Promise<ImagemCapa | null> {
  if (!execucao.dossie) return null;
  const fontes = execucao.dossie.fatos.flatMap((fato) => fato.fontes ?? []);
  return descobrirImagemCapa(fontes, execucao.dossie.links ?? [], {
    orcamentoMs: 10_000,
    assunto: execucao.pacote?.titulo ?? execucao.pauta?.tituloProvisorio ?? execucao.tema,
  });
}

/**
 * Monta o payload de distribuição de uma execução já publicada.
 * Retorna null quando a execução ainda não passou pelo Gate 2.
 */
export async function payloadDaExecucao(
  execucao: Execucao,
  publicadoEm?: Date | null,
): Promise<PayloadPublicacao | null> {
  if (execucao.estado !== 'publicada' || !execucao.pacote) return null;

  const pacote = PacotePublicacaoSchema.parse({
    ...execucao.pacote,
    dataApuracao: new Date(execucao.pacote.dataApuracao),
  });

  const capa = await capaDaExecucao(execucao);

  return montarPayloadPublicacao(pacote, {
    editoria: execucao.pauta?.editoria ?? null,
    aprovadoEm: execucao.decisao_gate2?.em ?? null,
    publicadoEm: publicadoEm ?? null,
    imagemUrl: capa?.url ?? null,
    imagemCredito: capa?.credito ?? null,
    // Enquanto a redação está em validação, todo envio entra como rascunho.
    // Para publicar de verdade, defina PUBLICAR_NO_SITE=true no .env.
    publicar: process.env.PUBLICAR_NO_SITE === 'true',
  });
}

export interface ResultadoEnvio {
  ok: boolean;
  mensagem: string;
  url?: string;
}

interface RespostaSite {
  ok?: boolean;
  acao?: 'criada' | 'atualizada' | 'inalterada';
  url?: string;
  erro?: string;
}

/** O destino pode devolver HTML (404 de rota inexistente); resumir em vez de despejar. */
function descreverCorpo(texto: string): string {
  const limpo = texto.trim();
  if (!limpo) return 'resposta vazia';
  if (limpo.startsWith('<')) return 'resposta HTML (rota de publicação não encontrada?)';
  return limpo.slice(0, 200);
}

/**
 * Envia o payload para `POST /api/publicacoes` do site.
 *
 * Mesmo contrato e mesmas regras de repetição do `publicar:enviar`: erros de
 * rede/5xx são tentados de novo; 4xx não.
 */
export async function enviarParaSite(payload: PayloadPublicacao): Promise<ResultadoEnvio> {
  const token = process.env.PUBLICACOES_TOKEN;
  if (!token) {
    return {
      ok: false,
      mensagem: 'PUBLICACOES_TOKEN não configurado no .env. O site recusaria o envio.',
    };
  }

  const base = (process.env.PUBLICACOES_URL ?? 'https://fla10.news').replace(/\/+$/, '');
  const destino = `${base}/api/publicacoes`;
  let ultimoErro = '';

  for (let tentativa = 1; tentativa <= 3; tentativa++) {
    try {
      const resposta = await fetch(destino, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`,
          'x-pipeline-versao': String(payload.versao),
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(30_000),
      });

      const texto = await resposta.text();
      let corpo: RespostaSite = {};
      if (texto) {
        try {
          corpo = JSON.parse(texto) as RespostaSite;
        } catch {
          corpo = { erro: descreverCorpo(texto) };
        }
      }

      if (resposta.ok) {
        return {
          ok: true,
          mensagem: `${corpo.acao ?? 'publicada'} · ${corpo.url ?? `${base}/${payload.slug}`}`,
          url: corpo.url ?? `${base}/${payload.slug}`,
        };
      }

      ultimoErro = `HTTP ${resposta.status}: ${corpo.erro ?? 'sem detalhe'}`;
      const transitorio =
        resposta.status === 408 ||
        resposta.status === 425 ||
        resposta.status === 429 ||
        resposta.status >= 500;
      if (!transitorio) return { ok: false, mensagem: ultimoErro };
    } catch (err) {
      ultimoErro =
        err instanceof Error && err.name === 'TimeoutError'
          ? 'tempo esgotado ao falar com o site'
          : `falha de rede: ${err instanceof Error ? err.message : String(err)}`;
    }

    if (tentativa < 3) await new Promise((r) => setTimeout(r, 2000 * tentativa));
  }

  return { ok: false, mensagem: `${ultimoErro} (${destino})` };
}

