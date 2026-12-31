/**
 * Checks that the AI key works, with one real text and one real photo request:
 *
 *   npm run check:ai
 *
 * Uses the same code and settings as the app. Never prints the key.
 */
import sharp from 'sharp';

async function main() {
  const { aiProvider } = await import('@/integrations/ai/provider');
  const { getStructuredAI } = await import('@/integrations/ai/structured-ai');
  const provider = aiProvider(process.env.WORKFLOW_AI_PROVIDER);
  console.log(`AI provider: ${provider}`);
  if (provider === 'mock') throw new Error('The stand-in AI is on. Remove AI_PROVIDER=mock from .env.');

  const ai = getStructuredAI();
  const text = await ai.generate({
    instruction: 'Rewrite the sentence in professional English.',
    context: 'sentence: i want leave tomorrow',
    fields: [{ name: 'rewritten', type: 'text' }],
  });
  console.log('Text:  ', text.values.rewritten);

  const photo = await sharp(
    Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400"><rect width="600" height="400" fill="white"/><g font-family="sans-serif" font-size="96"><text x="180" y="150">+40</text><text x="180" y="290">-60</text></g></svg>')
  ).png().toBuffer();
  const { values } = await ai.generate({
    instruction: 'Numbers with + are money earned and numbers with - are money spent. List every number exactly as written, with its sign.',
    context: '',
    fields: [{ name: 'numbers_read', type: 'list' }],
    attachments: [{ mediaType: 'image/png', data: photo.toString('base64') }],
  });
  // The AI only reads the numbers; the Calculate step adds them up, as in the app.
  const { calculate } = await import('@/lib/calculate');
  const { all } = calculate([{ name: 'total', formula: 'sum(numbers_read)' }], { connected: [{ name: 'Result', value: values }], inputs: {} });
  console.log('Photo: ', JSON.stringify(all), all.total === -20 ? '(correct)' : '(WRONG: should be -20)');
  if (all.total !== -20) process.exitCode = 1;
}

main().catch((error) => {
  console.error('Failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
