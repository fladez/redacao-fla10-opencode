import { z } from 'zod';

// ──────────────────────────────────────────────
// Enumerações editoriais
// ──────────────────────────────────────────────

export const FormatoMateria = z.enum([
  'onde_assistir',
  'pos_jogo',
  'pre_jogo',
  'raio_x_tatico',
  'analise_elenco_mercado',
  'analise_treinador',
  'reportagem',
  'flamengo_na_historia',
  'depois_do_apito',
  'voz_do_torcedor',
  'galeria_de_arte',
  'ultimas_noticias',
  'cronica',
  'opiniao',
]);

export const EstadoPauta = z.enum([
  'ideia',
  'reservada',
  'aprovada',
  'em_apuracao',
  'em_redacao',
  'em_revisao',
  'publicada',
  'adiada',
  'cancelada',
]);

export const PrioridadePauta = z.enum(['baixa', 'media', 'alta', 'urgente']);

// Taxonomia de afirmações (Manual de Apuração e Integridade Factual)
export const CategoriaAfirmacao = z.enum([
  'confirmada', // fonte confiável apropriada ao fato
  'atribuida', // fonte identificável, sem confirmação independente
  'contexto', // fato de fundo verificado e relevante
  'analise', // interpretação argumentada a partir de fatos
  'hipotese', // possibilidade explicitamente incerta
  'nao_confirmada', // não afirmar como fato
]);

// Hierarquia de fontes (Pesquisa e Fontes / Critérios de Confiabilidade)
export const HierarquiaFonte = z.enum([
  'primaria', // clube, competição, federação, documento, entrevista
  'jornalistica', // veículo com autoria, contexto e histórico
  'especializada', // contexto técnico, médico, jurídico ou histórico
  'relato', // redes sociais e relatos não confirmados
]);

export const TipoProblema = z.enum([
  'gramatica',
  'ortografia',
  'repeticao',
  'redundancia',
  'formatacao',
  'consistencia_fato',
  'tom',
]);

export const VereditoRevisao = z.enum(['aprovado', 'ajustes', 'reprovado']);

// ──────────────────────────────────────────────
// Fontes e fatos
// ──────────────────────────────────────────────

export const FonteSchema = z.object({
  url: z.string(),
  titulo: z.string(),
  hierarquia: HierarquiaFonte,
  quote: z.string().optional(), // trecho literal da página que sustenta o fato
  data: z.string().optional(),
  observacao: z.string().optional(),
});

export const DivergenciaSchema = z.object({
  versaoA: z.string(),
  versaoB: z.string(),
  resolucao: z.string(),
});

export const FatoSchema = z.object({
  descricao: z.string(),
  categoria: CategoriaAfirmacao,
  fontes: z.array(FonteSchema),
  score: z.number().min(0).max(1),
  quoteVerificado: z.boolean().optional(),
  divergencias: z.array(DivergenciaSchema).default([]),
});

export const DadoSchema = z.object({
  descricao: z.string(),
  valor: z.string(),
  fonte: z.string(),
});

// ──────────────────────────────────────────────
// Pauta
// ──────────────────────────────────────────────

export const PautaSchema = z.object({
  id: z.string().uuid(),
  tituloProvisorio: z.string(),
  dataCriacao: z.date(),
  dataAlvo: z.date().optional(),
  formato: FormatoMateria,
  editoria: z.string(),
  angulo: z.string(),
  // Nomes próprios do assunto (clubes, competição, pessoas): base de busca da
  // apuração. O título provisório é editorial e costuma não servir de consulta.
  termosDeBusca: z.array(z.string()).default([]),
  oQueComprovar: z.string().optional(),
  fontesAVerificar: z.array(z.string()).default([]),
  relacaoComPublicadas: z.array(z.string()).default([]),
  estado: EstadoPauta,
  prioridade: PrioridadePauta.default('media'),
  score: z.number().min(0).max(10).optional(),
  justificativa: z.string().optional(),
  ultimaAtualizacao: z.date(),
  urlPublicacao: z.string().optional(),
});

// ──────────────────────────────────────────────
// Dossiê (pesquisa + apuração)
// ──────────────────────────────────────────────

export const DossieSchema = z.object({
  pautaId: z.string().uuid(),
  fatos: z.array(FatoSchema),
  citacoes: z.array(z.string()),
  dados: z.array(DadoSchema),
  contextoHistorico: z.string(),
  entidades: z.array(z.string()),
  links: z.array(z.string()),
  contradicoes: z.array(z.string()).default([]),
  lacunas: z.array(z.string()).default([]),
});

// ──────────────────────────────────────────────
// Matéria (draft e pacote)
// ──────────────────────────────────────────────

export const SeoSchema = z.object({
  tituloSeo: z.string(),
  metaDescription: z.string(),
  palavraChavePrincipal: z.string(),
  palavrasChaveSecundarias: z.array(z.string()),
});

export const FichaTecnicaSchema = z.object({
  partida: z.string().optional(),
  data: z.string().optional(),
  horario: z.string().optional(),
  estadio: z.string().optional(),
  competicao: z.string().optional(),
  fase: z.string().optional(),
  transmissao: z.string().optional(),
  ingressos: z.string().optional(),
  arbitragem: z.string().optional(),
  publico: z.string().optional(),
  renda: z.string().optional(),
  gols: z.string().optional(),
});

export const DraftSchema = z.object({
  pautaId: z.string().uuid(),
  formato: FormatoMateria,
  titulo: z.string(),
  subtitulo: z.string(),
  corpo: z.string(), // HTML editorial: <h3> nos subtítulos, <br><br> ao fim de cada parágrafo
  resumoParaIa: z.string(),
  seo: SeoSchema,
  fichaTecnica: FichaTecnicaSchema.optional(),
  citacoes: z.array(z.string()),
  estilo: z.string(),
});

export const PacotePublicacaoSchema = z.object({
  pautaId: z.string().uuid(),
  titulo: z.string(),
  subtitulo: z.string(),
  slug: z.string(),
  corpo: z.string(),
  resumoParaIa: z.string(),
  seo: SeoSchema,
  fichaTecnica: FichaTecnicaSchema.optional(),
  creditos: z.string(),
  formato: FormatoMateria,
  dataApuracao: z.date(),
  versao: z.number().int(),
});

export const RelatorioRevisaoSchema = z.object({
  draftId: z.string().uuid(),
  veredito: VereditoRevisao,
  scoreQualidade: z.number().min(0).max(10),
  problemas: z.array(
    z.object({
      tipo: TipoProblema,
      trecho: z.string(),
      sugestao: z.string(),
    }),
  ),
  textoRevisado: z.string(),
  pacote: PacotePublicacaoSchema,
});

// ──────────────────────────────────────────────
// Auditoria
// ──────────────────────────────────────────────

export const BotRunSchema = z.object({
  id: z.string().uuid(),
  bot: z.string(),
  storyId: z.string().uuid(),
  prompt: z.string(),
  entrada: z.record(z.unknown()),
  saida: z.record(z.unknown()),
  tokensUsados: z.number().int(),
  custoUsd: z.number(),
  duracaoMs: z.number().int(),
  modelo: z.string(),
  criadoEm: z.date(),
});

// ──────────────────────────────────────────────
// Tipos derivados
// ──────────────────────────────────────────────

export type FormatoMateria = z.infer<typeof FormatoMateria>;
export type EstadoPauta = z.infer<typeof EstadoPauta>;
export type CategoriaAfirmacao = z.infer<typeof CategoriaAfirmacao>;
export type HierarquiaFonte = z.infer<typeof HierarquiaFonte>;
export type Fonte = z.infer<typeof FonteSchema>;
export type Fato = z.infer<typeof FatoSchema>;
export type Dossie = z.infer<typeof DossieSchema>;
export type Pauta = z.infer<typeof PautaSchema>;
export type Seo = z.infer<typeof SeoSchema>;
export type FichaTecnica = z.infer<typeof FichaTecnicaSchema>;
export type Draft = z.infer<typeof DraftSchema>;
export type PacotePublicacao = z.infer<typeof PacotePublicacaoSchema>;
export type RelatorioRevisao = z.infer<typeof RelatorioRevisaoSchema>;
export type BotRun = z.infer<typeof BotRunSchema>;
