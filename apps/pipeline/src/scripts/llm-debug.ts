// Depura a resposta bruta do LLM.
// Uso: pnpm exec tsx src/scripts/llm-debug.ts
import '../lib/env';
import { llm, LLM_MODEL, LLM_CONFIG } from '@newsroom/llm';

async function main() {
  console.log('LLM_CONFIG:', JSON.stringify(LLM_CONFIG));

  let res;
  try {
    res = await llm.chat.completions.create({
      model: LLM_MODEL,
      messages: [
        {
          role: 'system',
          content:
            'Você é um editor. Responda APENAS com um JSON válido com as chaves: ' +
            'tituloProvisorio (string), formato (uma das opções: pos_jogo, pre_jogo, ' +
            'onde_assistir, raio_x_tatico, ultimas_noticias, reportagem), editoria (string), ' +
            'angulo (string).',
        },
        { role: 'user', content: 'Tema: Flamengo' },
      ],
      response_format: { type: 'json_object' },
      temperature: 0.3,
    });
  } catch (err) {
    console.log('Sem response_format, tentando sem...');
    res = await llm.chat.completions.create({
      model: LLM_MODEL,
      messages: [
        {
          role: 'system',
          content: 'Responda APENAS com um JSON válido com tituloProvisorio, formato, editoria, angulo.',
        },
        { role: 'user', content: 'Tema: Flamengo' },
      ],
      temperature: 0.3,
    });
  }

  console.log('model:', res.model);
  console.log('finish_reason:', res.choices[0].finish_reason);
  console.log('usage:', JSON.stringify(res.usage));
  console.log('content:\n' + (res.choices[0].message.content ?? '(vazio)'));
}

main().catch((err) => {
  console.error('ERRO:', err);
  process.exit(1);
});
