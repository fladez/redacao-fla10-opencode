import { embed, EMBEDDINGS_AVAILABLE, EMBEDDINGS_DIMENSION, EMBEDDINGS_MODEL } from '@newsroom/llm';
import { Pool } from 'pg';

let pool: Pool | null = null;
let avisouIndisponivel = false;
let avisouDimensao = false;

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

// ── Vetores fora do pgvector ──────────────────────────────────
// O PostgreSQL portátil não traz a extensão vector. Nesse caso o seed guarda
// os vetores em `knowledge_vetores` (bytea) e a similaridade é calculada aqui:
// a base tem poucas centenas de trechos, então a força bruta é mais barata do
// que manter uma extensão nativa.

interface TrechoVetorial {
  file: string;
  content: string;
  vetor: Float32Array;
}

interface BaseVetorial {
  geradoEm: string;
  trechos: TrechoVetorial[];
}

let base: BaseVetorial | null = null;

function deBytea(bytes: Buffer): Float32Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const vetor = new Float32Array(bytes.byteLength / 4);
  for (let i = 0; i < vetor.length; i++) vetor[i] = view.getFloat32(i * 4, true);
  return vetor;
}

function cosseno(a: Float32Array, b: Float32Array): number {
  const tamanho = Math.min(a.length, b.length);
  let produto = 0;
  let normaA = 0;
  let normaB = 0;
  for (let i = 0; i < tamanho; i++) {
    produto += a[i] * b[i];
    normaA += a[i] * a[i];
    normaB += b[i] * b[i];
  }
  const denominador = Math.sqrt(normaA) * Math.sqrt(normaB);
  return denominador === 0 ? 0 : produto / denominador;
}

async function baseVetorial(db: Pool): Promise<BaseVetorial | null> {
  let meta: Array<{ chave: string; valor: string }>;
  try {
    ({ rows: meta } = await db.query<{ chave: string; valor: string }>(
      "SELECT chave, valor FROM memoria_config WHERE chave LIKE 'vetores:%'",
    ));
  } catch (err) {
    // Base semeada antes de haver embeddings: cai para a busca textual.
    if ((err as { code?: string }).code === '42P01') return null;
    throw err;
  }
  const valores = new Map(meta.map((linha) => [linha.chave, linha.valor]));
  const geradoEm = valores.get('vetores:gerado_em');
  const modelo = valores.get('vetores:modelo');
  const dimensao = Number(valores.get('vetores:dimensao'));

  if (!geradoEm) return null;
  if (modelo !== EMBEDDINGS_MODEL || dimensao !== EMBEDDINGS_DIMENSION) {
    if (!avisouDimensao) {
      avisouDimensao = true;
      console.warn(
        `[rag] vetores foram gerados com ${modelo} (${dimensao} dimensões), ` +
          `mas a configuração atual é ${EMBEDDINGS_MODEL} (${EMBEDDINGS_DIMENSION}). ` +
          'Rode `pnpm seed` para regravar a base; usando busca textual.',
      );
    }
    return null;
  }

  if (base && base.geradoEm === geradoEm) return base;

  const { rows } = await db.query<{ file: string; content: string; vetor: Buffer }>(
    `SELECT k.file, k.content, v.vetor
       FROM knowledge k
       JOIN knowledge_vetores v ON v.chunk_id = k.id`,
  );
  base = {
    geradoEm,
    trechos: rows.map((linha) => ({
      file: linha.file,
      content: linha.content,
      vetor: deBytea(linha.vetor),
    })),
  };
  return base;
}

/**
 * Busca na base de conhecimento (guia de redação, formatos, exemplos, painel).
 * Com provedor de embeddings usa vetores — pgvector quando a extensão existe,
 * senão a coluna `knowledge_vetores` comparada em memória. Sem provedor, ou
 * com a base vetorial desatualizada, cai para a busca textual em português
 * com desempate por trigrama. As tabelas são criadas pelo seed.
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
      const vetor = await embed(query);
      let encontrados: string[] | null = null;

      const { rowCount } = await db.query(
        "SELECT 1 FROM pg_extension WHERE extname = 'vector'",
      );
      if (rowCount) {
        const { rows } = await db.query(
          `SELECT content FROM knowledge
            WHERE embedding IS NOT NULL ${filtro}
            ORDER BY embedding <=> $1::vector
            LIMIT $2`,
          filePrefix
            ? [JSON.stringify(vetor), limit, `${filePrefix}%`]
            : [JSON.stringify(vetor), limit],
        );
        if (rows.length > 0) {
          encontrados = rows.map((r: { content: string }) => r.content);
        }
      }

      if (!encontrados) {
        const vetorial = await baseVetorial(db);
        if (vetorial) {
          const consulta = Float32Array.from(vetor);
          const trechos = filePrefix
            ? vetorial.trechos.filter((trecho) => trecho.file.startsWith(filePrefix))
            : vetorial.trechos;
          const melhores = trechos
            .map((trecho) => ({ trecho, score: cosseno(consulta, trecho.vetor) }))
            .sort((a, b) => b.score - a.score)
            .slice(0, limit)
            .map(({ trecho }) => trecho.content);
          if (melhores.length > 0) encontrados = melhores;
        }
      }

      if (encontrados) {
        avisouIndisponivel = false;
        return encontrados;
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
