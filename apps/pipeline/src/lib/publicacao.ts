// Carrega o pacote de uma execução publicada e monta o payload de distribuição.
//
// Compartilhado entre `publicar:export` (grava JSON/HTML) e `publicar:enviar`
// (POST para o destino), para que os dois caminhos usem exatamente o mesmo
// contrato e o mesmo checksum.
import '../lib/env';
import { Pool } from 'pg';
import {
  FonteSchema,
  PacotePublicacaoSchema,
  descobrirImagemCapa,
  montarPayloadPublicacao,
  type Fonte,
  type PayloadPublicacao,
} from '@newsroom/types';

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface LinhaExecucao {
  id: string;
  estado: string;
  pacote: Record<string, unknown> | null;
  dossie: {
    fatos?: { fontes?: unknown[] }[];
    links?: string[];
  } | null;
  pauta: { editoria?: string } | null;
  decisao_gate2: { aprovada?: boolean; em?: string } | null;
  pauta_id: string | null;
  publicado_em: Date | null;
}

export interface OpcoesPayloadLocal {
  imagemUrl?: string | null;
  imagemCredito?: string | null;
  /** `false` monta o payload como rascunho para pré-visualização no destino. */
  publicar?: boolean;
  /** `false` mantém a imagem institucional do destino. */
  buscarImagem?: boolean;
}

/** Erro de uso/estado, com mensagem pronta para o operador. */
export class PublicacaoIndisponivel extends Error {}

export async function carregarPayloadPublicacao(
  execucaoId: string,
  opcoes: OpcoesPayloadLocal = {},
): Promise<PayloadPublicacao> {
  if (!UUID.test(execucaoId)) {
    throw new PublicacaoIndisponivel(`Identificador de execução inválido: ${execucaoId}`);
  }
  if (!process.env.DATABASE_URL) {
    throw new PublicacaoIndisponivel('DATABASE_URL não configurada no .env.');
  }

  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  try {
    const { rows } = await pool.query<LinhaExecucao>(
      `SELECT e.id, e.estado, e.pacote, e.dossie, e.pauta, e.decisao_gate2, e.pauta_id, p.publicado_em
         FROM execucoes e
         LEFT JOIN publicacoes p ON p.pauta_id = e.pauta_id
        WHERE e.id = $1
        ORDER BY p.publicado_em DESC NULLS LAST
        LIMIT 1`,
      [execucaoId],
    );

    const linha = rows[0];
    if (!linha) {
      throw new PublicacaoIndisponivel(`Execução não encontrada: ${execucaoId}`);
    }
    if (linha.estado !== 'publicada') {
      throw new PublicacaoIndisponivel(
        `A execução está em "${linha.estado}". Só execuções aprovadas no Gate 2 podem ser publicadas.`,
      );
    }
    if (!linha.pacote) {
      throw new PublicacaoIndisponivel('A execução não tem pacote de publicação gravado.');
    }

    const pacote = PacotePublicacaoSchema.parse({
      ...linha.pacote,
      dataApuracao: new Date(String(linha.pacote.dataApuracao)),
    });

    // Capa: usa a indicação do operador; sem ela, tenta a imagem social da fonte
    // primária do dossiê. Sem imagem utilizável, o destino cai no logo.
    let imagemUrl = opcoes.imagemUrl?.trim() || null;
    let imagemCredito = opcoes.imagemCredito?.trim() || null;

    if (!imagemUrl && opcoes.buscarImagem !== false) {
      const fontes: Fonte[] = (linha.dossie?.fatos ?? []).flatMap((fato) => {
        const validadas = FonteSchema.array().safeParse(fato.fontes ?? []);
        return validadas.success ? validadas.data : [];
      });

      const capa = await descobrirImagemCapa(fontes, linha.dossie?.links ?? [], {
        assunto: pacote.titulo,
      });
      if (capa) {
        imagemUrl = capa.url;
        imagemCredito = imagemCredito ?? capa.credito;
      }
    }

    if (!imagemUrl) imagemCredito = null;

    return montarPayloadPublicacao(pacote, {
      editoria: linha.pauta?.editoria ?? null,
      // Padrão seguro: rascunho. O operador precisa pedir a publicação.
      publicar: opcoes.publicar ?? false,
      imagemUrl,
      imagemCredito,
      aprovadoEm: linha.decisao_gate2?.em ?? null,
      publicadoEm: linha.publicado_em,
    });
  } finally {
    await pool.end();
  }
}
