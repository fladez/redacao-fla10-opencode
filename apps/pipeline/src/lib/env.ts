// Carrega o .env (do diretório atual ou da raiz do projeto).
import { existsSync } from 'fs';
import { join } from 'path';
import { fileURLToPath } from 'url';

const candidates = [
  join(process.cwd(), '.env'),
  fileURLToPath(new URL('../../../../.env', import.meta.url)),
];

for (const file of candidates) {
  if (!existsSync(file)) continue;
  try {
    process.loadEnvFile(file);
    break;
  } catch {
    // .env indisponível ou inválido — segue com as variáveis do ambiente
  }
}
