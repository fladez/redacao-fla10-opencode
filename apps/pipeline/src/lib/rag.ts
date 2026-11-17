import { embed, EMBEDDINGS_AVAILABLE } from '@newsroom/llm';
import { Pool } from 'pg';

let pool: Pool | null = null;
let avisouIndisponivel = false;

function descrever(err: unknown): string {
  const e = err as { message?: string; code?: string };
  return e?.message || e?.code || String(err);
}

function avisar(err: unknown): void {
  if (avisouIndisponivel) return;
  avisouIndisponivel = true;
  console.warn('[rag] indisponível:', descrever(err));
}

function getPool(): Pool | null {
  if (!process.env.DATABASE_URL) return null;
  pool ??= new Pool({ connectionString: process.env.DATABASE_URL });
  return pool;
}

export function ragDisponivel(): boolean {
  return Boolean(process.env.DATABASE_URL);
}

/**
 * Busca na base de conhecimento (guia de redação, formatos, exemplos, painel).
 * Usa vetor quando há provedor de embeddings; caso contrário, busca textual
 * em português com desempate por trigrama. A tabela é criada pelo seed.
 */
export async function searchKnowledge(
  query: string,
  limit = 5,
  filePrefix?: string,
): Promise<string[]> {
  const db = getPool();
  if (!db) return [];

  const filtro = filePrefix ? 'AND file LIKE $3' : '';
  const paramsTexto = filePrefix ? [query, limit, `${filePrefix}%`] : [query, limit];

  if (EMBEDDINGS_AVAILABLE) {
    try {
      const vector = JSON.stringify(await embed(query));
      const { rows } = await db.query(
        `SELECT content FROM knowledge
          WHERE embedding IS NOT NULL ${filtro}
          ORDER BY embedding <=> $1::vector
          LIMIT $2`,
        filePrefix ? [vector, limit, `${filePrefix}%`] : [vector, limit],
      );
      if (rows.length > 0) {
        avisouIndisponivel = false;
        return rows.map((r: { content: string }) => r.content);
      }
    } catch (err) {
      console.warn('[rag] vetor indisponível, usando texto:', (err as Error).message);
    }
  }

  try {
    // Busca textual: consulta em português, com trigrama como desempate.
    const { rows } = await db.query(
      `SELECT content
         FROM knowledge
        WHERE true ${filtro}
        ORDER BY ts_rank(tsv, plainto_tsquery('portuguese', $1)) DESC,
                 similarity(content, $1) DESC
        LIMIT $2`,
      paramsTexto,
    );
    avisouIndisponivel = false;
    return rows.map((r: { content: string }) => r.content);
  } catch (err) {
    avisar(err);
    return [];
  }
}
