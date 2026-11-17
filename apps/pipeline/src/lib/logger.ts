import { appendFileSync } from 'fs';
import { fileURLToPath } from 'url';

// Relativo ao pacote, não ao diretório de onde o processo foi iniciado: o
// dashboard e o CLI precisam escrever no mesmo histórico.
const ARQUIVO_PADRAO = fileURLToPath(new URL('../../bot-runs.jsonl', import.meta.url));

export interface BotRun {
  bot: string;
  storyId: string;
  prompt: string;
  entrada: unknown;
  saida: unknown;
  tokensUsados: number;
  custoUsd: number;
  duracaoMs: number;
  modelo: string;
}

export function track(run: BotRun): void {
  const line = JSON.stringify({ ...run, criadoEm: new Date().toISOString() });
  const file = process.env.BOT_RUNS_FILE ?? ARQUIVO_PADRAO;
  appendFileSync(file, line + '\n');
  console.log(`[${run.bot}] ${run.duracaoMs}ms · ${run.tokensUsados} tokens · $${run.custoUsd.toFixed(4)}`);
}
