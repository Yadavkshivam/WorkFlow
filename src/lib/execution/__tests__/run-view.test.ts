/**
 * @jest-environment node
 */
import sharp from 'sharp';
import { overlayRunOnNodes, runProgress } from '../run-view';

describe('overlayRunOnNodes', () => {
  const nodes = [
    { id: 'a', type: 'groqNode', data: { prompt: 'hi', output: 'old a' } },
    { id: 'b', type: 'responseNode', data: { output: 'old b' } },
  ];

  it('applies run outputs and statuses without mutating the input graph', () => {
    const result = overlayRunOnNodes(
      nodes,
      [{ id: 'a', name: 'A', type: 'groqNode', status: 'success' }],
      { a: 'new a' }
    ) as any[];

    expect(result[0].data).toEqual(expect.objectContaining({ prompt: 'hi', output: 'new a', executionStatus: 'success' }));
    // Nodes the run did not touch keep their previous output and show as idle.
    expect(result[1].data).toEqual(expect.objectContaining({ output: 'old b', executionStatus: 'idle' }));
    expect(nodes[0].data.output).toBe('old a');
  });

  it('surfaces node errors and tolerates missing run data', () => {
    const failed = overlayRunOnNodes(nodes, [{ id: 'a', name: 'A', type: 'groqNode', status: 'failed', error: 'boom' }], null) as any[];
    expect(failed[0].data).toEqual(expect.objectContaining({ executionStatus: 'failed', executionError: 'boom', output: 'old a' }));
    expect(overlayRunOnNodes(null, null, null)).toEqual([]);
  });
});

// An answer over 4.5 MB doesn't get through Vercel, and the canvas would show "Running" for ever (R-2).
describe('runProgress', () => {
  it('has no settings of steps and no large pictures, and a small one when the run is over', async () => {
    const noise = await sharp({ create: { width: 1600, height: 1200, channels: 3, background: 'white', noise: { type: 'gaussian', mean: 128, sigma: 60 } } }).jpeg({ quality: 95 }).toBuffer();
    const photo = `data:image/jpeg;base64,${noise.toString('base64')}`;
    expect(photo.length).toBeGreaterThan(1_000_000);
    const nodes = [
      { id: 'form', type: 'requestInputs', data: { fields: [{ name: 'photo', value: photo }] } },
      { id: 'http', type: 'httpNode', data: { headers: 'Authorization: SECRET' } },
      { id: 'crop', type: 'cropImageNode', data: {} },
      { id: 'out', type: 'responseNode', data: {} },
    ];
    const details = [{ id: 'crop', name: 'Crop', type: 'cropImageNode', status: 'success' }];
    const outputs = { crop: photo, out: { note: 'fine', pictures: [photo, 'data:image/png;base64,AAAA'] } };

    const going = await runProgress(nodes, details, outputs, { over: false });
    expect(JSON.stringify(going)).not.toMatch(/SECRET|fields/);
    expect(JSON.stringify(going).length).toBeLessThan(2_000);
    expect(going[2]).toEqual({ id: 'crop', type: 'cropImageNode', data: { output: null, result: null, executionStatus: 'success', executionError: undefined } });

    const over = await runProgress(nodes, details, outputs, { over: true });
    const shown = String(over[2].data.output);
    expect(shown.length).toBeLessThan(600_000);
    expect((await sharp(Buffer.from(shown.split(',')[1], 'base64')).metadata()).width).toBe(800);
    expect(over[3].data.output).toEqual({ note: 'fine', pictures: [expect.stringMatching(/^data:image\/jpeg/), 'data:image/png;base64,AAAA'] });
  });

  it('leaves out a picture that can’t be read', async () => {
    const [{ data }] = await runProgress([{ id: 'a' }], [], { a: `data:image/png;base64,${'A'.repeat(300_000)}` }, { over: true });
    expect(data.output).toBeNull();
  });
});
