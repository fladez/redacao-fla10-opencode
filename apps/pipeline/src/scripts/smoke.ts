// Teste de fumaça: valida busca, base de conhecimento e schemas sem precisar de LLM.
// Uso: pnpm exec tsx src/scripts/smoke.ts
import {
  DraftSchema,
  DossieSchema,
  PautaSchema,
  RelatorioRevisaoSchema,
} from '@newsroom/types';
import { loadKnowledgeFile } from '../lib/knowledge';
import { searchWeb } from '../lib/search';

async function main() {
  console.log('1) Busca na web (Google News RSS)...');
  const resultados = await searchWeb('Flamengo', 5);
  console.log(`   ${resultados.length} resultados`);
  resultados.slice(0, 3).forEach((r) => console.log(`   - ${r.title} (${r.source})`));

  console.log('\n2) Base de conhecimento...');
  const arquivos = [
    'identidade/identidade-editorial.md',
    'manual/estilo-e-formatacao.md',
    'formatos/onde-assistir.md',
    'memoria/painel-de-pautas.md',
  ];
  for (const arquivo of arquivos) {
    const conteudo = await loadKnowledgeFile(arquivo);
    console.log(`   ${arquivo}: ${conteudo.length} bytes`);
  }

  console.log('\n3) Schemas...');
  const pauta = PautaSchema.parse({
    id: crypto.randomUUID(),
    tituloProvisorio: 'Flamengo vence o clássico',
    dataCriacao: new Date(),
    formato: 'pos_jogo',
    editoria: 'Futebol',
    angulo: 'Análise da campanha',
    estado: 'aprovada',
    ultimaAtualizacao: new Date(),
  });
  console.log(`   Pauta OK: ${pauta.tituloProvisorio}`);

  const dossie = DossieSchema.parse({
    pautaId: crypto.randomUUID(),
    fatos: [
      {
        descricao: 'Flamengo venceu por 3 a 0',
        categoria: 'confirmada',
        fontes: [],
        score: 0.9,
        divergencias: [],
      },
    ],
    citacoes: [],
    dados: [],
    contextoHistorico: '',
    entidades: ['Flamengo'],
    links: [],
  });
  console.log(`   Dossiê OK: ${dossie.fatos.length} fato(s)`);

  const draft = DraftSchema.parse({
    pautaId: crypto.randomUUID(),
    formato: 'pos_jogo',
    titulo: 'Flamengo vence o clássico',
    subtitulo: 'Equipe reassume a liderança',
    corpo: '<h3>Primeiro tempo</h3><br>\nO Flamengo começou melhor.<br><br>',
    resumoParaIa: 'Resumo factual.',
    seo: {
      tituloSeo: 'Flamengo vence o clássico',
      metaDescription: 'Equipe reassume a liderança.',
      palavraChavePrincipal: 'Flamengo',
      palavrasChaveSecundarias: [],
    },
    citacoes: [],
    estilo: 'pos_jogo',
  });
  console.log(`   Draft OK: ${draft.titulo}`);

  const relatorio = RelatorioRevisaoSchema.parse({
    draftId: crypto.randomUUID(),
    veredito: 'aprovado',
    scoreQualidade: 8,
    problemas: [],
    textoRevisado: draft.corpo,
    pacote: {
      pautaId: crypto.randomUUID(),
      titulo: draft.titulo,
      subtitulo: draft.subtitulo,
      slug: 'flamengo-vence-o-classico',
      corpo: draft.corpo,
      resumoParaIa: draft.resumoParaIa,
      seo: draft.seo,
      creditos: 'Redação Fla10',
      formato: draft.formato,
      dataApuracao: new Date(),
      versao: 1,
    },
  });
  console.log(`   Relatório OK: ${relatorio.veredito}`);

  console.log('\n✅ Smoke test passou.');
}

main().catch((err) => {
  console.error('❌ Smoke test falhou:', err);
  process.exit(1);
});
