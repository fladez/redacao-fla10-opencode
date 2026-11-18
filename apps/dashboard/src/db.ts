import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import type { Dossie, Draft, Pauta, RelatorioRevisao, PacotePublicacao } from '@newsroom/types';

export type EstadoExecucao =
  | 'na_fila'
  | 'executando'
  | 'aguardando_gate1'
  | 'aguardando_gate2'
  | 'publicada'
  | 'rejeitada'
  | 'sem_dados'
  | 'erro'
  | 'interrompida';

export interface Decisao {
  aprovada: boolean;
  motivo?: string;
  em: string;
}

export interface Execucao {
  id: string;
  tema: string;
  estado: EstadoExecucao;
  etapa: string;
  mensagem: string;
  pauta_id: string | null;
  pauta: Pauta | null;
  dossie: Dossie | null;
  draft: Draft | null;
  relatorio: RelatorioRevisao | null;
  pacote: PacotePublicacao | null;
  decisao_gate1: Decisao | null;
  decisao_gate2: Decisao | null;
  motivo: string | null;
  erro: string | null;
  criado_em: Date;
  atualizado_em: Date;
}

let pool: Pool | null = null;

function getPool(): Pool {
  if (!pool) {
    if (!process.env.DATABASE_URL) {
      throw new Error('DATABASE_URL não configurada no .env.');
    }
    pool = new Pool({ connectionString: process.env.DATABASE_URL });
  }
  return pool;
}

export async function prepararBanco(): Promise<void> {
  await getPool().query(`
    CREATE TABLE IF NOT EXISTS execucoes (
      id UUID PRIMARY KEY,
      tema TEXT NOT NULL,
      estado TEXT NOT NULL DEFAULT 'na_fila',
      etapa TEXT NOT NULL DEFAULT 'fila',
      mensagem TEXT NOT NULL DEFAULT '',
      pauta_id UUID,
      pauta JSONB,
      dossie JSONB,
      draft JSONB,
      relatorio JSONB,
      pacote JSONB,
      decisao_gate1 JSONB,
      decisao_gate2 JSONB,
      motivo TEXT,
      erro TEXT,
      criado_em TIMESTAMPTZ NOT NULL DEFAULT now(),
      atualizado_em TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE INDEX IF NOT EXISTS execucoes_estado_idx
      ON execucoes (estado, atualizado_em DESC);
  `);
}

/**
 * Execuções que ficaram abertas quando o servidor caiu não podem ser retomadas.
 * A pauta delas também não foi publicada: fica rejeitada para não bloquear,
 * como duplicata, uma nova tentativa da mesma história.
 */
export async function marcarInterrompidas(): Promise<number> {
  const { rows } = await getPool().query(
    `WITH alvo AS (
       UPDATE execucoes
          SET estado = 'interrompida',
              motivo = 'Servidor reiniciado antes da conclusão.',
              atualizado_em = now()
        WHERE estado IN ('na_fila', 'executando', 'aguardando_gate1', 'aguardando_gate2')
        RETURNING pauta_id
     ),
     rejeitadas AS (
       UPDATE pautas
          SET estado = 'rejeitada',
              -- Só substitui a justificativa quando ela era a aprovação do
              -- Conferidor: um motivo de recusa anterior deve ser preservado.
              motivo = CASE
                         WHEN estado = 'aprovada'
                         THEN 'Execução interrompida sem publicação.'
                         ELSE motivo
                       END,
              atualizado_em = now()
        WHERE id IN (SELECT pauta_id FROM alvo WHERE pauta_id IS NOT NULL)
          AND estado <> 'publicada'
        RETURNING id
     )
     SELECT count(*)::int AS total FROM alvo`,
  );
  return (rows[0]?.total as number) ?? 0;
}

/**
 * Repara pautas que ficaram "aprovadas" em execuções já encerradas sem
 * publicação (interrompida, rejeitada ou sem dados): elas não podem bloquear,
 * como duplicata, uma nova tentativa da mesma história. Pauta sem nenhuma
 * execução também é liberada, mas só depois de algumas horas, para não
 * atropelar o intervalo entre o registro da pauta e o início do run.
 */
export async function liberarPautasEncerradas(): Promise<number> {
  const { rowCount } = await getPool().query(
    `UPDATE pautas p
        SET estado = 'rejeitada',
            -- A pauta está "aprovada": o motivo guardado é a justificativa do
            -- Conferidor. Trocar pelo motivo real do encerramento.
            motivo = CASE
                       WHEN EXISTS (
                         SELECT 1 FROM execucoes e
                          WHERE e.pauta_id = p.id
                            AND e.estado = 'sem_dados'
                       ) THEN 'Execução terminou sem dados suficientes.'
                       ELSE 'Execução encerrada sem publicação.'
                     END,
            atualizado_em = now()
      WHERE p.estado = 'aprovada'
        AND NOT EXISTS (
          SELECT 1 FROM execucoes e
           WHERE e.pauta_id = p.id
             AND e.estado = 'publicada'
        )
        AND (
          EXISTS (
            SELECT 1 FROM execucoes e
             WHERE e.pauta_id = p.id
               AND e.estado IN ('interrompida', 'rejeitada', 'sem_dados')
          )
          OR (
            NOT EXISTS (SELECT 1 FROM execucoes e WHERE e.pauta_id = p.id)
            AND p.criado_em < now() - interval '6 hours'
          )
        )`,
  );
  return rowCount ?? 0;
}

export async function criarExecucao(tema: string): Promise<string> {
  const id = randomUUID();
  await getPool().query(
    `INSERT INTO execucoes (id, tema, estado, etapa, mensagem)
     VALUES ($1, $2, 'na_fila', 'fila', 'Aguardando início.')`,
    [id, tema],
  );
  return id;
}

const COLUNAS = new Set([
  'estado',
  'etapa',
  'mensagem',
  'pauta_id',
  'pauta',
  'dossie',
  'draft',
  'relatorio',
  'pacote',
  'decisao_gate1',
  'decisao_gate2',
  'motivo',
  'erro',
]);

export async function atualizarExecucao(
  id: string,
  campos: Record<string, unknown>,
): Promise<void> {
  const entradas = Object.entries(campos).filter(
    ([coluna, valor]) => COLUNAS.has(coluna) && valor !== undefined,
  );
  if (entradas.length === 0) return;

  const sets = entradas.map(([coluna], i) => `${coluna} = $${i + 2}`);
  const valores = entradas.map(([, valor]) => {
    if (valor === null) return null;
    if (valor instanceof Date) return valor;
    if (typeof valor === 'object') return JSON.stringify(valor);
    return valor;
  });

  await getPool().query(
    `UPDATE execucoes
        SET ${sets.join(', ')}, atualizado_em = now()
      WHERE id = $1`,
    [id, ...valores],
  );
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function obterExecucao(id: string): Promise<Execucao | null> {
  // ID inválido não deve virar erro 500 do Postgres.
  if (!UUID.test(id)) return null;
  const { rows } = await getPool().query<Execucao>(
    'SELECT * FROM execucoes WHERE id = $1',
    [id],
  );
  return rows[0] ?? null;
}

export async function listarExecucoes(
  limite = 30,
  estados?: EstadoExecucao[],
): Promise<Execucao[]> {
  const { rows } = estados?.length
    ? await getPool().query<Execucao>(
        `SELECT * FROM execucoes
          WHERE estado = ANY($1)
          ORDER BY atualizado_em DESC
          LIMIT $2`,
        [estados, limite],
      )
    : await getPool().query<Execucao>(
        `SELECT * FROM execucoes
          ORDER BY atualizado_em DESC
          LIMIT $1`,
        [limite],
      );
  return rows;
}

export interface Contagem {
  publicadas: number;
  rejeitadas: number;
  aguardando: number;
  emAndamento: number;
}

export async function contarExecucoes(): Promise<Contagem> {
  const { rows } = await getPool().query<{
    publicadas: string;
    rejeitadas: string;
    aguardando: string;
    em_andamento: string;
  }>(`
    SELECT
      count(*) FILTER (WHERE estado = 'publicada') AS publicadas,
      count(*) FILTER (WHERE estado = 'rejeitada') AS rejeitadas,
      count(*) FILTER (WHERE estado IN ('aguardando_gate1', 'aguardando_gate2')) AS aguardando,
      count(*) FILTER (WHERE estado IN ('na_fila', 'executando')) AS em_andamento
    FROM execucoes
  `);
  const r = rows[0];
  return {
    publicadas: Number(r.publicadas),
    rejeitadas: Number(r.rejeitadas),
    aguardando: Number(r.aguardando),
    emAndamento: Number(r.em_andamento),
  };
}

export interface MemoriaContagem {
  publicacoes: number;
  pautas: number;
}

/** Totais da memória editorial (inclui o histórico importado). */
export async function contarMemoria(): Promise<MemoriaContagem> {
  const { rows } = await getPool().query<{ publicacoes: string; pautas: string }>(`
    SELECT
      (SELECT count(*) FROM publicacoes) AS publicacoes,
      (SELECT count(*) FROM pautas) AS pautas
  `);
  return {
    publicacoes: Number(rows[0].publicacoes),
    pautas: Number(rows[0].pautas),
  };
}

/** Data em que a matéria foi gravada na memória editorial. */
export async function dataPublicacao(pautaId: string | null): Promise<Date | null> {
  if (!pautaId) return null;
  try {
    const { rows } = await getPool().query<{ publicado_em: Date }>(
      `SELECT publicado_em FROM publicacoes
        WHERE pauta_id = $1
        ORDER BY publicado_em DESC
        LIMIT 1`,
      [pautaId],
    );
    return rows[0]?.publicado_em ?? null;
  } catch {
    // Memória ainda não inicializada: a exportação usa a data de aprovação.
    return null;
  }
}

export async function encerrarPool(): Promise<void> {
  await pool?.end();
  pool = null;
}
