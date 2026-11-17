// Carrega o .env da raiz do monorepo, independentemente do diretório atual.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const candidatos = [
  join(process.cwd(), '.env'),
  fileURLToPath(new URL('../../../.env', import.meta.url)),
];

for (const arquivo of candidatos) {
  if (!existsSync(arquivo)) continue;
  try {
    process.loadEnvFile(arquivo);
    break;
  } catch {
    // .env inválido — segue com as variáveis do ambiente
  }
}
