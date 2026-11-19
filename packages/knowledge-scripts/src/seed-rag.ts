// Semeia a base de conhecimento no PostgreSQL (pgvector quando disponível;
// sem a extensão, os vetores vão para `knowledge_vetores` e a comparação é
// feita em memória pelo pipeline). Sem provedor de embeddings, busca textual
// em português com trigram.
// Uso:
//   pnpm --filter @newsroom/knowledge-scripts seed [-- --reset]
//   pnpm --filter @newsroom/knowledge-scripts seed -- --dry-run
import './env';
import { readdir, readFile } from 'fs/promises';
import { join } from 'path';
import { fileURLToPath } from 'url';
import {
  embed,
  EMBEDDINGS_AVAILABLE,
  EMBEDDINGS_DIMENSION,
  EMBEDDINGS_MODEL,
} from '@newsroom/llm';
import { Pool } from 'pg';

const knowledgeDir = fileURLToPath(new URL('../../knowledge/', import.meta.url));
const dryRun = process.argv.includes('--dry-run');

if (!dryRun && !process.env.DATABASE_URL) {
  console.error('DATABASE_URL é obrigatória (ou use --dry-run).');
  process.exit(1);
}

const pool = dryRun ? null : new Pool({ connectionString: process.env.DATABASE_URL });

async function* walk(dir: string): AsyncGenerator<string> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(full);
    else if (entry.name.endsWith('.md')) yield full;
  }
}

function chunkMarkdown(content: string, maxChars = 1800): string[] {
  const sections = content.split(/(?=^#{1,4}\s)/m);
  const chunks: string[] = [];

  for (const section of sections) {
    if (!section.trim()) continue;

    if (section.length <= maxChars) {
      chunks.push(section.trim());
      continue;
    }

    let current = '';
    for (const para of section.split(/\n{2,}/)) {
      if (current.length + para.length > maxChars && current.trim()) {
        chunks.push(current.trim());
        current = '';
      }
      current += para + '\n\n';
    }
    if (current.trim()) chunks.push(current.trim());
  }

  return chunks;
}

async function main() {
  if (dryRun) {
    let total = 0;
    let files = 0;
    for await (const file of walk(knowledgeDir)) {
      const rel = file.slice(knowledgeDir.length);
      const chunks = chunkMarkdown(await readFile(file, 'utf8'));
      files++;
      total += chunks.length;
      console.log(`${rel} → ${chunks.length} chunks`);
    }
    console.log(`\n[dry-run] ${files} arquivos, ${total} chunks (nada foi gravado).`);
    return;
  }

  // pgvector é opcional. Sem a extensão, os vetores ficam em
  // `knowledge_vetores` e a comparação é feita em memória pelo pipeline.
  let temVector = false;
  try {
    await pool!.query('CREATE EXTENSION IF NOT EXISTS vector');
    temVector = true;
  } catch {
    // PostgreSQL portátil não traz a extensão: segue com a tabela de vetores.
  }
  await pool!.query('CREATE EXTENSION IF NOT EXISTS pg_trgm');

  const vetoresEmMemoria = !temVector && EMBEDDINGS_AVAILABLE;

  const colunaEmbedding = temVector ? `,\n      embedding vector(${EMBEDDINGS_DIMENSION})` : '';

  await pool!.query(`
    CREATE TABLE IF NOT EXISTS knowledge (
      id BIGSERIAL PRIMARY KEY,
      source TEXT NOT NULL,
      file TEXT NOT NULL,
      content TEXT NOT NULL${colunaEmbedding},
      tsv tsvector GENERATED ALWAYS AS (to_tsvector('portuguese', content)) STORED
    );

    CREATE INDEX IF NOT EXISTS knowledge_tsv_idx ON knowledge USING gin (tsv);
    CREATE INDEX IF NOT EXISTS knowledge_trgm_idx ON knowledge USING gin (content gin_trgm_ops);

    CREATE TABLE IF NOT EXISTS publicacoes (
      id UUID PRIMARY KEY,
      pauta_id UUID,
      titulo TEXT NOT NULL,
      subtitulo TEXT NOT NULL DEFAULT '',
      angulo TEXT NOT NULL DEFAULT '',
      formato TEXT NOT NULL DEFAULT '',
      slug TEXT NOT NULL DEFAULT '',
      resumo TEXT NOT NULL DEFAULT '',
      corpo TEXT NOT NULL DEFAULT '',
      publicado_em TIMESTAMPTZ NOT NULL DEFAULT now()${colunaEmbedding},
      tsv tsvector GENERATED ALWAYS AS (
        to_tsvector('portuguese', titulo || ' ' || subtitulo || ' ' || angulo)
      ) STORED
    );

    CREATE INDEX IF NOT EXISTS publicacoes_tsv_idx ON publicacoes USING gin (tsv);
    CREATE INDEX IF NOT EXISTS publicacoes_titulo_trgm_idx ON publicacoes USING gin (titulo gin_trgm_ops);
    CREATE UNIQUE INDEX IF NOT EXISTS publicacoes_pauta_idx
      ON publicacoes (pauta_id) WHERE pauta_id IS NOT NULL;

    CREATE TABLE IF NOT EXISTS pautas (
      id UUID PRIMARY KEY,
      titulo TEXT NOT NULL,
      angulo TEXT NOT NULL DEFAULT '',
      formato TEXT NOT NULL DEFAULT '',
      estado TEXT NOT NULL DEFAULT 'ideia',
      motivo TEXT NOT NULL DEFAULT '',
      criado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
      atualizado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
      tsv tsvector GENERATED ALWAYS AS (
        to_tsvector('portuguese', titulo || ' ' || angulo)
      ) STORED
    );

    CREATE INDEX IF NOT EXISTS pautas_tsv_idx ON pautas USING gin (tsv);
    CREATE INDEX IF NOT EXISTS pautas_titulo_trgm_idx ON pautas USING gin (titulo gin_trgm_ops);
  `);

  // Bancos criados antes de haver provedor de embeddings ganham a coluna depois.
  if (temVector) {
    await pool!.query(
      `ALTER TABLE knowledge ADD COLUMN IF NOT EXISTS embedding vector(${EMBEDDINGS_DIMENSION})`,
    );
    await pool!.query(
      `ALTER TABLE publicacoes ADD COLUMN IF NOT EXISTS embedding vector(${EMBEDDINGS_DIMENSION})`,
    );
  }

  // Vetores sem pgvector: tabela própria + metadados para o pipeline saber
  // com qual modelo/dimensão a base foi gerada (e quando).
  if (vetoresEmMemoria) {
    await pool!.query(`
      CREATE TABLE IF NOT EXISTS knowledge_vetores (
        chunk_id BIGINT PRIMARY KEY REFERENCES knowledge(id) ON DELETE CASCADE,
        vetor BYTEA NOT NULL
      );

      CREATE TABLE IF NOT EXISTS memoria_config (
        chave TEXT PRIMARY KEY,
        valor TEXT NOT NULL
      );
    `);
  }

  // A base é derivada dos arquivos: recriar evita duplicar chunks a cada seed.
  // CASCADE leva junto a tabela de vetores, que referencia knowledge.
  await pool!.query('TRUNCATE knowledge RESTART IDENTITY CASCADE');
  console.log('Tabela knowledge substituída.');

  let total = 0;
  for await (const file of walk(knowledgeDir)) {
    const rel = file.slice(knowledgeDir.length);
    const chunks = chunkMarkdown(await readFile(file, 'utf8'));

    for (const chunk of chunks) {
      if (temVector && EMBEDDINGS_AVAILABLE) {
        const vector = JSON.stringify(await embed(chunk));
        await pool!.query(
          'INSERT INTO knowledge (source, file, content, embedding) VALUES ($1, $2, $3, $4)',
          [rel, rel, chunk, vector],
        );
      } else if (vetoresEmMemoria) {
        const { rows } = await pool!.query<{ id: string }>(
          'INSERT INTO knowledge (source, file, content) VALUES ($1, $2, $3) RETURNING id',
          [rel, rel, chunk],
        );
        const vetor = Float32Array.from(await embed(chunk));
        await pool!.query(
          'INSERT INTO knowledge_vetores (chunk_id, vetor) VALUES ($1, $2)',
          [rows[0].id, Buffer.from(vetor.buffer, vetor.byteOffset, vetor.byteLength)],
        );
      } else {
        await pool!.query(
          'INSERT INTO knowledge (source, file, content) VALUES ($1, $2, $3)',
          [rel, rel, chunk],
        );
      }
      total++;
    }

    console.log(`${rel} → ${chunks.length} chunks`);
  }

  if (vetoresEmMemoria) {
    for (const [chave, valor] of [
      ['vetores:modelo', EMBEDDINGS_MODEL],
      ['vetores:dimensao', String(EMBEDDINGS_DIMENSION)],
      ['vetores:gerado_em', new Date().toISOString()],
    ]) {
      await pool!.query(
        `INSERT INTO memoria_config (chave, valor) VALUES ($1, $2)
         ON CONFLICT (chave) DO UPDATE SET valor = EXCLUDED.valor`,
        [chave, valor],
      );
    }
  }

  if (temVector && EMBEDDINGS_AVAILABLE) {
    console.log(`Vetores: pgvector (vector(${EMBEDDINGS_DIMENSION})).`);
  } else if (vetoresEmMemoria) {
    console.log(`Vetores: knowledge_vetores em memória (${EMBEDDINGS_MODEL}, ${EMBEDDINGS_DIMENSION}).`);
  } else {
    console.log('Sem provedor de embeddings: busca textual (tsvector + trigram).');
  }

  console.log(`\nTotal: ${total} chunks inseridos.`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => pool?.end());
