import { createInterface } from 'readline/promises';
import './lib/env';
import { executarPipeline, type EntradaGate2, type Progresso } from './runner';
import type { Pauta } from '@newsroom/types';

/**
 * Executa o pipeline em sequência, sem Temporal.
 * Os gates são perguntados no terminal; a lógica é a mesma do dashboard.
 *
 * Uso:
 *   pnpm local                          # interativo (pergunta nos gates)
 *   pnpm local -- --auto-approve        # aprova tudo automaticamente
 *   pnpm local -- --theme " Flamengo"   # define o tema
 */
const args = process.argv.slice(2);
const autoApprove = args.includes('--auto-approve');
const themeIndex = args.indexOf('--theme');
const theme = (themeIndex >= 0 ? args[themeIndex + 1] : 'Flamengo: próximos jogos e situação do elenco')?.trim();

const rl = createInterface({ input: process.stdin, output: process.stdout });

if (!process.env.LLM_API_KEY && !process.env.OPENAI_API_KEY) {
  console.error('❌ Defina LLM_API_KEY (ou OPENAI_API_KEY) no ambiente ou no .env.');
  process.exit(1);
}

async function ask(question: string): Promise<boolean> {
  if (autoApprove) {
    console.log(`${question} → sim (auto-approve)`);
    return true;
  }
  const answer = (await rl.question(`${question} (s/n): `)).trim().toLowerCase();
  return answer === 's' || answer === 'sim';
}

async function askMotivo(question: string): Promise<string> {
  if (autoApprove) return '';
  return (await rl.question(`${question} (opcional): `)).trim();
}

function secao(numero: string, titulo: string) {
  console.log(`\n${'═'.repeat(60)}\n${numero} ${titulo}\n${'═'.repeat(60)}`);
}

function imprimirProgresso(p: Progresso) {
  switch (p.etapa) {
    case 'editor':
      secao('①', 'Editor — definindo a pauta');
      console.log(p.mensagem);
      break;
    case 'pesquisador1':
      secao('②', 'Pesquisador 1 — prospecção');
      console.log(p.mensagem);
      break;
    case 'conferidor':
      secao('③', 'Conferidor — triagem');
      console.log(p.mensagem);
      break;
    case 'pesquisador2':
      secao('④', 'Pesquisador 2 — pesquisa profunda');
      console.log(p.mensagem);
      break;
    case 'apurador':
      secao('⑤', 'Apurador — verificação');
      console.log(p.mensagem);
      break;
    case 'jornalista':
      secao('⑥', 'Jornalista — redação');
      console.log(p.mensagem);
      break;
    case 'revisor': {
      secao('⑦', 'Revisor — revisão final');
      console.log(p.mensagem);
      const problemas = p.relatorio?.problemas ?? [];
      if (problemas.length > 0) {
        console.log(`\nProblemas apontados (${problemas.length}):`);
        for (const problema of problemas.slice(0, 8)) {
          console.log(`  • [${problema.tipo}] ${problema.trecho}`);
          console.log(`    → ${problema.sugestao}`);
        }
      }
      break;
    }
    default:
      break;
  }
}

function imprimirPauta(pauta: Pauta) {
  console.log(JSON.stringify(pauta, null, 2));
}

async function gate1(pauta: Pauta) {
  secao('GATE 1', 'Aprovação da pauta');
  imprimirPauta(pauta);
  const aprovada = await ask('\nAprovar a pauta?');
  return {
    aprovada,
    motivo: aprovada ? '' : await askMotivo('Motivo da rejeição'),
  };
}

async function gate2({ relatorio }: EntradaGate2) {
  secao('GATE 2', 'Aprovação do texto final');
  const pacote = relatorio.pacote;

  console.log(`Veredito do Revisor: ${relatorio.veredito} (${relatorio.scoreQualidade}/10)`);
  if (relatorio.veredito === 'reprovado') {
    console.log('⚠️  O Revisor reprovou a matéria. A decisão final é do editor.');
  }
  if (relatorio.problemas.length > 0) {
    console.log(`\nProblemas apontados (${relatorio.problemas.length}):`);
    for (const problema of relatorio.problemas.slice(0, 10)) {
      console.log(`  • [${problema.tipo}] ${problema.trecho}`);
      console.log(`    → ${problema.sugestao}`);
    }
  }

  console.log(`\nTítulo:    ${pacote.titulo}`);
  console.log(`Subtítulo: ${pacote.subtitulo}`);
  console.log(`Slug:      ${pacote.slug}`);
  console.log(`\nResumo para IA:\n${pacote.resumoParaIa}`);
  console.log(`\nCorpo:\n${pacote.corpo}`);
  console.log(`\nSEO:\n${JSON.stringify(pacote.seo, null, 2)}`);
  if (pacote.fichaTecnica) {
    console.log(`\nFicha técnica:\n${JSON.stringify(pacote.fichaTecnica, null, 2)}`);
  }

  const aprovada = await ask('\nAprovar o texto final?');
  return {
    aprovada,
    motivo: aprovada ? '' : await askMotivo('Motivo da rejeição'),
  };
}

async function main() {
  console.log('=== Redação Virtual — execução local ===\n');

  const resultado = await executarPipeline(theme!, {
    onProgresso: imprimirProgresso,
    gate1,
    gate2,
  });

  switch (resultado.status) {
    case 'publicada':
      console.log('\n✅ Matéria pronta para publicação.');
      console.log(JSON.stringify(resultado.relatorio?.pacote, null, 2));
      break;
    case 'rejeitada_triagem':
      console.log('\n❌ Pauta rejeitada na triagem.');
      break;
    case 'rejeitada_gate1':
      console.log(`\n❌ Pauta rejeitada pelo editor. ${resultado.motivo ?? ''}`.trim());
      break;
    case 'rejeitada_gate2':
      console.log(`\n❌ Texto rejeitado pelo editor. ${resultado.motivo ?? ''}`.trim());
      break;
    case 'dados_insuficientes':
      console.log('\n❌ Sem fatos utilizáveis. Pipeline encerrado.');
      break;
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => rl.close());
