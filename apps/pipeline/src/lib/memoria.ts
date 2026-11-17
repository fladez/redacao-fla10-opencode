// Memória editorial no PostgreSQL local.
//
// Duas tabelas:
//   publicacoes — matérias aprovadas no Gate 2
//   pautas      — toda pauta que passou pelo Gate 1 (aprovada ou rejeitada)
//
// A deduplicação usa similaridade de trigrama + full-text. Sem provedor de
// embeddings não há busca semântica; o limiar é calibrado para o que o
// trigrama consegue distinguir.
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { EMBEDDINGS_AVAILABLE } from '@newsroom/llm';

let pool: Pool | null = null;
let avisouIndisponivel = false;

function avisar(prefixo: string, err: unknown): void {
  if (avisouIndisponivel) return;
  avisouIndisponivel = true;
  const e = err as { message?: string; code?: string };
  console.warn(`[memoria] ${prefixo}:`, e?.message || e?.code || String(err));
}

function getPool(): Pool | null {
  if (!process.env.DATABASE_URL) return null;
  pool ??= new Pool({ connectionString: process.env.DATABASE_URL });
  return pool;
}

export function memoriaDisponivel(): boolean {
  return Boolean(process.env.DATABASE_URL);
}

export interface Publicacao {
  pautaId: string;
  titulo: string;
  subtitulo: string;
  angulo: string;
  formato: string;
  slug: string;
  resumo: string;
  corpo: string;
}

export interface PautaRegistrada {
  id: string;
  titulo: string;
  angulo: string;
  formato: string;
  estado: 'aprovada' | 'rejeitada' | 'publicada';
  motivo?: string;
}

export interface Similar {
  origem: 'publicacao' | 'pauta';
  id: string;
  titulo: string;
  subtitulo: string;
  angulo: string;
  formato: string;
  data: Date;
  similaridade: number;
}

/** Grava a matéria aprovada no Gate 2. Reaprovar a mesma pauta atualiza o texto. */
export async function registrarPublicacao(p: Publicacao): Promise<void> {
  const db = getPool();
  if (!db) return;

  try {
    await db.query(
      `INSERT INTO publicacoes
         (id, pauta_id, titulo, subtitulo, angulo, formato, slug, resumo, corpo)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (pauta_id) WHERE pauta_id IS NOT NULL DO UPDATE SET
         titulo = EXCLUDED.titulo,
         subtitulo = EXCLUDED.subtitulo,
         angulo = EXCLUDED.angulo,
         formato = EXCLUDED.formato,
         slug = EXCLUDED.slug,
         resumo = EXCLUDED.resumo,
         corpo = EXCLUDED.corpo`,
      [
        randomUUID(),
        p.pautaId,
        p.titulo,
        p.subtitulo,
        p.angulo,
        p.formato,
        p.slug,
        p.resumo,
        p.corpo,
      ],
    );
    console.log(`[memoria] publicação registrada: ${p.titulo}`);
  } catch (err) {
    // Memória indisponível não pode derrubar a aprovação do texto.
    console.warn('[memoria] não foi possível registrar a publicação:', (err as Error).message);
  }
}

/** Registra a decisão do Gate 1 (aprovada ou rejeitada, com motivo). */
export async function registrarPauta(p: PautaRegistrada): Promise<void> {
  const db = getPool();
  if (!db) return;

  try {
    await db.query(
      `INSERT INTO pautas (id, titulo, angulo, formato, estado, motivo)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (id) DO UPDATE SET
         estado = EXCLUDED.estado,
         motivo = EXCLUDED.motivo,
         atualizado_em = now()`,
      [p.id, p.titulo, p.angulo, p.formato, p.estado, p.motivo ?? ''],
    );
  } catch (err) {
    console.warn('[memoria] não foi possível registrar a pauta:', (err as Error).message);
  }
}

/**
 * Pautas e publicações parecidas com o título proposto.
 * O score é a maior similaridade entre o título consultado e o registro
 * (similarity para títulos de tamanho parecido, word_similarity quando o
 * registro é mais longo).
 */
export async function pautasSimilares(
  titulo: string,
  limit = 5,
  janelaDias = 365,
): Promise<Similar[]> {
  const db = getPool();
  if (!db) return [];

  try {
    const { rows } = await db.query(
      `SELECT * FROM (
         SELECT 'publicacao'::text AS origem,
                id::text,
                titulo,
                subtitulo,
                angulo,
                formato,
                publicado_em AS data,
                GREATEST(
                  similarity(titulo, $1),
                  word_similarity($1, titulo),
                  word_similarity(titulo, $1)
                ) AS similaridade
           FROM publicacoes
          WHERE publicado_em > now() - ($2 || ' days')::interval
         UNION ALL
         SELECT 'pauta'::text,
                id::text,
                titulo,
                ''::text,
                angulo,
                formato,
                atualizado_em,
                GREATEST(
                  similarity(titulo, $1),
                  word_similarity($1, titulo),
                  word_similarity(titulo, $1)
                )
           FROM pautas
          WHERE atualizado_em > now() - ($2 || ' days')::interval
            AND estado NOT IN ('rejeitada', 'cancelada')
       ) s
       ORDER BY similaridade DESC
       LIMIT $3`,
      [titulo, janelaDias, limit],
    );

    avisouIndisponivel = false;
    return rows.map((r) => ({
      origem: r.origem as 'publicacao' | 'pauta',
      id: r.id,
      titulo: r.titulo,
      subtitulo: r.subtitulo,
      angulo: r.angulo,
      formato: r.formato,
      data: r.data as Date,
      similaridade: Number(r.similaridade),
    }));
  } catch (err) {
    avisar('busca de similares indisponível', err);
    return [];
  }
}

/** Contexto curto para os prompts: o que já foi publicado e decidido. */
export async function contextoMemoria(limite = 12): Promise<string> {
  const db = getPool();
  if (!db) return '';

  try {
    const [publicacoes, pautas] = await Promise.all([
      db.query(
        `SELECT titulo, subtitulo, formato, publicado_em
           FROM publicacoes
          ORDER BY publicado_em DESC
          LIMIT $1`,
        [limite],
      ),
      db.query(
        `SELECT titulo, formato, estado, motivo, atualizado_em
           FROM pautas
          WHERE atualizado_em > now() - interval '180 days'
          ORDER BY atualizado_em DESC
          LIMIT $1`,
        [limite],
      ),
    ]);

    const linhas: string[] = [];
    for (const r of publicacoes.rows) {
      const data = new Date(r.publicado_em).toISOString().slice(0, 10);
      linhas.push(`[publicada ${data}] ${r.titulo} — ${r.subtitulo} (${r.formato})`);
    }
    for (const r of pautas.rows) {
      const data = new Date(r.atualizado_em).toISOString().slice(0, 10);
      const motivo = r.motivo ? ` — motivo: ${r.motivo}` : '';
      linhas.push(`[pauta ${r.estado} ${data}] ${r.titulo} (${r.formato})${motivo}`);
    }

    if (linhas.length === 0) return '';
    avisouIndisponivel = false;
    const embeddings = EMBEDDINGS_AVAILABLE ? 'busca vetorial' : 'busca textual';
    return `${embeddings} · ${linhas.length} registros recentes:\n${linhas.join('\n')}`;
  } catch (err) {
    avisar('contexto indisponível', err);
    return '';
  }
}
