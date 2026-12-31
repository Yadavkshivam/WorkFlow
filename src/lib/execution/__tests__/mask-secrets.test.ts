import { HIDDEN, maskDefinition, maskSecrets } from '../mask-secrets';

const http = (data: Record<string, unknown>, type = 'httpNode') => (maskSecrets([{ id: 'h', type, position: { x: 1, y: 2 }, data }]) as { data: Record<string, unknown> }[])[0].data;

describe('maskSecrets', () => {
  it.each([
    ['Authorization: Bearer SECRET', `Authorization: ${HIDDEN}`],
    ['X-Api-Key:SECRET\nContent-Type: application/json', `X-Api-Key: ${HIDDEN}\nContent-Type: application/json`],
    ['Authorization: Bearer {{inputs.key}}', 'Authorization: Bearer {{inputs.key}}'],
    ['Authorization: Bearer {{inputs.key}}SECRET', `Authorization: ${HIDDEN}`],
    ['SECRET', HIDDEN],
    ['{"Authorization":"Bearer SECRET","Accept":"text/plain"}', `{"Authorization":"${HIDDEN}","Accept":"text/plain"}`],
    ['{"Authorization": SECRET}', HIDDEN],
  ])('headers: %s', (headers, shown) => expect(http({ headers }).headers).toBe(shown));

  it.each([
    ['https://api.example.com', 'https://api.example.com'],
    ['https://api.example.com/', 'https://api.example.com/'],
    ['https://api.example.com/x?token=SECRET', `https://api.example.com/${HIDDEN}`],
    ['https://hooks.example.com/services/SECRET', `https://hooks.example.com/${HIDDEN}`],
    ['https://me:SECRET@api.example.com/x', `https://api.example.com/${HIDDEN}`],
    ['https://me:SEC/RET@api.example.com', HIDDEN],
    ['https://api.example.com?SECRET', `https://api.example.com/${HIDDEN}`],
    ['{{inputs.address}}', '{{inputs.address}}'],
    ['api.example.com?token=SECRET', HIDDEN],
  ])('address: %s', (url, shown) => {
    expect(http({ url }).url).not.toContain('SEC');
    if (shown !== HIDDEN) expect(http({ url }).url).toBe(shown);
  });

  it('hides bodies, and settings that sound like a key in any step', () => {
    expect(http({ body: '{"key":"SECRET"}', method: 'POST', label: 'Send' })).toEqual({ body: HIDDEN, method: 'POST', label: 'Send' });
    expect(http({ body: '{{Response}}' }).body).toBe('{{Response}}');
    expect(http({ apiKey: 'SECRET', prompt: 'Say hello' }, 'groqNode')).toEqual({ apiKey: HIDDEN, prompt: 'Say hello' });
  });

  it('hides the test value of a form field named like a key, and of no other (R-9)', () => {
    const fields = [{ id: '1', name: 'api_key', value: 'SECRET' }, { id: '2', name: 'x', label: 'Access token', value: 'SECRET' }, { id: '3', name: 'city', value: 'Pune' }, { id: '4', name: 'password', value: '' }];
    expect(http({ fields }, 'requestInputs')).toEqual({
      fields: [{ ...fields[0], value: HIDDEN }, { ...fields[1], value: HIDDEN }, fields[2], fields[3]],
    });
  });

  it('changes nothing else, and not what it was given', () => {
    const node = { id: 'h', type: 'httpNode', position: { x: 1, y: 2 }, data: { headers: 'A: SECRET', output: 'answer' } };
    expect(maskSecrets([node, null, { id: 'x' }])).toEqual([{ ...node, data: { headers: `A: ${HIDDEN}`, output: 'answer' } }, null, { id: 'x' }]);
    expect(node.data.headers).toBe('A: SECRET');
    expect(maskDefinition({ nodes: [node], edges: [1] })).toEqual({ nodes: [{ ...node, data: { headers: `A: ${HIDDEN}`, output: 'answer' } }], edges: [1] });
    for (const odd of [null, undefined, 'x', { edges: [] }]) expect(maskDefinition(odd)).toEqual(odd);
  });
});
