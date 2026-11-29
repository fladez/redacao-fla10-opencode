import { z } from 'zod';
import {
  CategoriaAfirmacao,
  FichaTecnicaSchema,
  FormatoMateria,
  HierarquiaFonte,
  PrioridadePauta,
  SeoSchema,
  TipoProblema,
  VereditoRevisao,
} from '@newsroom/types';

// ── Pauta (Editor e Pesquisador 1) ──────────────────────────
const StringOrList = z.union([z.string(), z.array(z.string())]);

export const PautaLLMSchema = z.object({
  tituloProvisorio: z.string(),
  formato: FormatoMateria,
  editoria: z.string(),
  angulo: z.string(),
  termosDeBusca: z.array(z.string()).default([]),
  oQueComprovar: StringOrList.optional(),
  fontesAVerificar: z.array(z.string()).default([]),
  prioridade: PrioridadePauta.default('media'),
});

// ── Triagem (Conferidor) ────────────────────────────────────
export const TriagemSchema = z.object({
  relevancia: z.number().min(0).max(10),
  atualidade: z.number().min(0).max(10),
  aprofundamento: z.number().min(0).max(10),
  riscoLegal: z.number().min(0).max(10),
  duplicado: z.boolean(),
  // Id do registro da memória que sustenta a duplicidade (quando marcada).
  duplicadoCom: z.string().optional(),
  prioridade: PrioridadePauta,
  justificativa: z.string(),
});

// ── Dossiê (Pesquisador 2) ──────────────────────────────────
export const FatoLLMSchema = z.object({
  descricao: z.string(),
  hierarquia: HierarquiaFonte,
  blocos: z.array(z.number().int()), // índices das frases que sustentam o fato
});

export const DossieLLMSchema = z.object({
  fatos: z.array(FatoLLMSchema),
  citacoes: z.array(z.string()),
  dados: z.array(z.object({ descricao: z.string(), valor: z.string(), fonte: z.string() })),
  contextoHistorico: StringOrList,
  entidades: z.array(z.string()),
  links: z.array(z.string()),
  contradicoes: z.array(z.string()).default([]),
  lacunas: z.array(z.string()).default([]),
});

/** Passada por matéria: a mesma extração, restrita a uma fonte que o modelo ignorou. */
export const FatosDeFonteSchema = z.object({
  fatos: z.array(FatoLLMSchema),
});

// ── Apuração ────────────────────────────────────────────────
const CategoriaLLM = z.preprocess(
  (valor) => (CategoriaAfirmacao.safeParse(valor).success ? valor : 'nao_confirmada'),
  CategoriaAfirmacao,
);

export const CategorizacaoSchema = z.object({
  fatos: z.array(
    z.object({
      indice: z.number().int(),
      categoria: CategoriaLLM,
      score: z.number().min(0).max(1),
      sustenta: z.boolean(),
    }),
  ),
});

const ParDivergencia = z.union([
  z.object({
    a: z.number().int(),
    b: z.number().int(),
    motivo: z.string().optional(),
  }),
  z
    .array(z.number().int())
    .length(2)
    .transform(([a, b]) => ({ a, b })),
]);

export const DivergenciasSchema = z.object({
  pares: z.array(ParDivergencia).default([]),
});

export const ResolucaoSchema = z.object({
  vencedora: z.number().int(),
  resolucao: z.string(),
});

// ── Redação (Jornalista) ────────────────────────────────────
export const SecaoSchema = z.object({
  subtitulo: z.string().optional(),
  paragrafos: z.array(z.string()),
});

export const DraftLLMSchema = z.object({
  titulo: z.string(),
  subtitulo: z.string(),
  resumoParaIa: z.string(),
  seo: SeoSchema,
  fichaTecnica: FichaTecnicaSchema.optional(),
  secoes: z.array(SecaoSchema),
});

/** Segunda passada do Jornalista: apenas acrescentar parágrafos, sem reescrever. */
// O modelo às vezes devolve só o texto do parágrafo (string), sem o objeto com
// a seção. Aceitar a forma curta evita perder a expansão inteira.
const AdicaoExpansaoSchema = z.preprocess(
  (valor) =>
    typeof valor === 'string' ? { secao: 999, paragrafo: valor } : valor,
  z.object({
    secao: z.coerce.number().int().min(1).catch(999),
    paragrafo: z.string().min(40),
  }),
);

export const ExpansaoSchema = z.object({
  adicoes: z.array(AdicaoExpansaoSchema),
});

// ── Revisão (Revisor) ───────────────────────────────────────
// O modelo às vezes inventa um tipo de problema: cai no mais próximo em vez de falhar.
const TipoProblemaLLM = z.preprocess(
  (valor) => (TipoProblema.safeParse(valor).success ? valor : 'consistencia_fato'),
  TipoProblema,
);

export const RevisaoLLMSchema = z.object({
  veredito: VereditoRevisao,
  scoreQualidade: z.number().min(0).max(10),
  problemas: z.array(
    z.object({
      tipo: TipoProblemaLLM,
      trecho: z.string(),
      sugestao: z.string(),
    }),
  ),
  textoRevisado: z.string(),
  titulo: z.string().optional(),
  subtitulo: z.string().optional(),
  resumoParaIa: z.string().optional(),
  seo: SeoSchema.optional(),
});
