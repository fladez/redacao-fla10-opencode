import { readFile } from 'fs/promises';
import { join } from 'path';
import { fileURLToPath } from 'url';

// apps/pipeline/src/lib/knowledge.ts → 4 níveis até a raiz → packages/knowledge/
const defaultDir = fileURLToPath(new URL('../../../../packages/knowledge/', import.meta.url));

export const KNOWLEDGE_DIR = process.env.KNOWLEDGE_DIR ?? defaultDir;

/** Lê um arquivo da base de conhecimento curada. */
export async function loadKnowledgeFile(path: string): Promise<string> {
  return readFile(join(KNOWLEDGE_DIR, path), 'utf8');
}
