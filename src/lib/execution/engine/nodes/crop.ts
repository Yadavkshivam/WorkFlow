// Crop image: cuts a percentage rectangle out of a connected image.
import type { Edge, Node } from '@xyflow/react';
import sharp from 'sharp';
import { registerNodeExecutor } from '../registry';
import { canonicalNodeType, getIncomingInputs } from '../graph';
import type { RuntimeOutput } from '../types';
import { dataNumber, errorMessage } from '../../node-data';

const MAX_INPUT_PIXELS = 40_000_000; // about 7,000 x 5,700

// Crop rectangle in percent of the image (x, y, width, height).
function cropBox(data: unknown) {
  return {
    x: dataNumber(data, 'x', 0),
    y: dataNumber(data, 'y', 0),
    width: dataNumber(data, 'width', 100),
    height: dataNumber(data, 'height', 100),
  };
}

export async function executeCropImage(node: Node, inputImage: unknown) {
  if (!inputImage || typeof inputImage !== 'string' || !inputImage.startsWith('data:image/')) {
    throw new Error("Crop Image node requires a valid Base64 image connected to the 'Input Image' handle.");
  }


  const detectedMime = inputImage.split(';')[0].split(':')[1] || '';
  if (detectedMime === 'image/heic' || detectedMime === 'image/heif') {
    throw new Error('HEIC/HEIF images are not supported by the crop engine. Convert to JPEG or PNG first.');
  }

  const rawBuffer = Buffer.from(inputImage.split(',')[1] ?? '', 'base64');
  let normalised: Buffer;

  try {
    // A small, highly compressed file can decode to gigabytes of pixels.
    normalised = await sharp(rawBuffer, { limitInputPixels: MAX_INPUT_PIXELS }).jpeg({ quality: 92 }).toBuffer();
  } catch (error) {
    throw new Error(`Cannot read the uploaded image. Make sure it is a JPEG or PNG file. (${errorMessage(error)})`);
  }

  const image = sharp(normalised);
  const metadata = await image.metadata();
  const fullWidth = metadata.width || 1;
  const fullHeight = metadata.height || 1;

  const { x, y, width, height } = cropBox(node.data);

  const left = Math.min(Math.max(0, Math.floor((x / 100) * fullWidth)), fullWidth - 1);
  const top = Math.min(Math.max(0, Math.floor((y / 100) * fullHeight)), fullHeight - 1);
  const extW = Math.floor((width / 100) * fullWidth);
  const extH = Math.floor((height / 100) * fullHeight);
  const safeWidth = Math.min(Math.max(1, extW), fullWidth - left);
  const safeHeight = Math.min(Math.max(1, extH), fullHeight - top);

  const croppedBuffer = await image
    .extract({ left, top, width: safeWidth, height: safeHeight })
    .toBuffer();

  return `data:image/jpeg;base64,${croppedBuffer.toString('base64')}`;
}

export function buildCropPayload(node: Node, edges: Edge[], outputs: Map<string, RuntimeOutput>) {
  const type = canonicalNodeType(node.type);
  if (type !== 'cropImageNode') {
    throw new Error(`Unsupported Crop payload node type: ${node.type}`);
  }

  const { inputs } = getIncomingInputs(node, edges, outputs);
  const inputImage = inputs['Input Image'];

  if (!inputImage || typeof inputImage !== 'string' || !inputImage.startsWith('data:image/')) {
    throw new Error("Crop Image node requires a valid Base64 image connected to the 'Input Image' handle.");
  }

  return { imageUrl: inputImage, ...cropBox(node.data) };
}

registerNodeExecutor('cropImageNode', async ({ node, inputs }) => {
  const image = await executeCropImage(node, inputs['Input Image']);
  return { output: image, 'Output Image': image, Response: image, result: image };
});
