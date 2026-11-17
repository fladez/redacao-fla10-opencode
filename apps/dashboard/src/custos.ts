import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ARQUIVO_PADRAO = fileURLToPath(new URL('../../pipeline/bot-runs.jsonl', import.meta.url));

interface LinhaRun {
  bot: string;
  storyId: string;
  entrada?: { briefing?: unknown } | null;
  tokensUsados: number;
  custoUsd: number;
  duracaoMs: number;
  modelo: string;
  criadoEm: string;
}

export interface CustoExecucao {
  chamadas: number;
  tokens: number;
  usd: number;
  duracaoMs: number;
  bots: Array<{ bot: string; modelo: string; tokens: number; usd: number; duracaoMs: number }>;
}

/** Custo acumulado da execução a partir do log de auditoria do pipeline. */
export function custoDaExecucao(
  pautaId: string | null,
  tema?: string,
  criadoEm?: Date | string,
): CustoExecucao | null {
  if (!pautaId) return null;

  const arquivo = process.env.BOT_RUNS_FILE
    ? resolve(process.env.BOT_RUNS_FILE)
    : ARQUIVO_PADRAO;
  let conteudo: string;
  try {
    conteudo = readFileSync(arquivo, 'utf8');
  } catch {
    return null;
  }

  // O Editor planeja a pauta antes de o id definitivo existir. Ele é
  // correlacionado pelo briefing e pela janela de tempo da execução.
  const inicio = criadoEm ? new Date(criadoEm).getTime() - 60_000 : null;
  const pertence = (run: LinhaRun): boolean => {
    if (run.storyId === pautaId) return true;
    if (run.bot !== 'editor' || !tema) return false;
    if (run.entrada?.briefing !== tema) return false;
    if (inicio === null) return true;
    const quando = Date.parse(run.criadoEm);
    return Number.isFinite(quando) && quando >= inicio;
  };

  const custo: CustoExecucao = { chamadas: 0, tokens: 0, usd: 0, duracaoMs: 0, bots: [] };
  for (const linha of conteudo.split('\n')) {
    if (!linha.trim()) continue;
    let run: LinhaRun;
    try {
      run = JSON.parse(linha) as LinhaRun;
    } catch {
      continue;
    }
    if (!pertence(run)) continue;

    custo.chamadas++;
    custo.tokens += run.tokensUsados ?? 0;
    custo.usd += run.custoUsd ?? 0;
    custo.duracaoMs += run.duracaoMs ?? 0;
    custo.bots.push({
      bot: run.bot,
      modelo: run.modelo,
      tokens: run.tokensUsados ?? 0,
      usd: run.custoUsd ?? 0,
      duracaoMs: run.duracaoMs ?? 0,
    });
  }

  return custo.chamadas > 0 ? custo : null;
}
