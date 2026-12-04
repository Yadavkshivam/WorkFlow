import type { Edge, Node } from "@xyflow/react";

export function buildSampleWorkflowGraph(): { name: string; nodes: Node[]; edges: Edge[] } {
  const nodes: Node[] = [
    {
      id: "node-inputs",
      type: "requestInputs",
      position: { x: 140, y: 470 },
      deletable: false,
      data: {
        fields: [
          {
            id: "var_text",
            name: "text_field",
            type: "text_field",
            value: "Product: Wireless Bluetooth Headphones. Features: Noise cancellation, 30-hour battery, foldable design."
          },
          { id: "var_image", name: "image_field", type: "image_field", value: "" }
        ],
      },
    },
    {
      id: "node-crop-1",
      type: "cropImageNode",
      position: { x: 520, y: 500 },
      data: { x: 20, y: 20, width: 60, height: 60 },
    },
    {
      id: "node-crop-2",
      type: "cropImageNode",
      position: { x: 520, y: 900 },
      data: { x: 0, y: 0, width: 100, height: 50 },
    },
    {
      id: "node-groq-1",
      type: "groqNode",
      position: { x: 520, y: 20 },
      data: {
        prompt: "{{text_field}}",
        systemPrompt: "You are a marketing copywriter. Write a one-paragraph product description."
      },
    },
    {
      id: "node-groq-2",
      type: "groqNode",
      position: { x: 900, y: 100 },
      data: {
        prompt: "{{Response}}",
        systemPrompt: "Condense the following product description into a tweet-length hook (under 240 characters)."
      },
    },
    {
      id: "node-groq-final",
      type: "groqNode",
      position: { x: 1280, y: 360 },
      data: {
        prompt: "{{Response}}",
        systemPrompt: "You are a social media manager. Combine the tweet hook and the two product crops into a final marketing post."
      },
    },
    {
      id: "node-response",
      type: "responseNode",
      position: { x: 1680, y: 520 },
      deletable: false,
      data: {
        variables: [{ id: "res_1", name: "groq_llama_3", type: "text" }],
      },
    },
  ];

  const edges: Edge[] = [
    { id: "e-in-img-crop1", source: "node-inputs", target: "node-crop-1", sourceHandle: "image_field", targetHandle: "Input Image", animated: true, style: { stroke: "purple", strokeWidth: 2 } },
    { id: "e-in-img-crop2", source: "node-inputs", target: "node-crop-2", sourceHandle: "image_field", targetHandle: "Input Image", animated: true, style: { stroke: "purple", strokeWidth: 2 } },
    { id: "e-in-text-groq1", source: "node-inputs", target: "node-groq-1", sourceHandle: "text_field", targetHandle: "Prompt", animated: true, style: { stroke: "purple", strokeWidth: 2 } },
    { id: "e-groq1-groq2", source: "node-groq-1", target: "node-groq-2", sourceHandle: "Response", targetHandle: "Prompt", animated: true, style: { stroke: "purple", strokeWidth: 2 } },
    { id: "e-groq2-final", source: "node-groq-2", target: "node-groq-final", sourceHandle: "Response", targetHandle: "Prompt", animated: true, style: { stroke: "purple", strokeWidth: 2 } },
    { id: "e-crop1-final", source: "node-crop-1", target: "node-groq-final", sourceHandle: "Output Image", targetHandle: "Image (Vision)", animated: true, style: { stroke: "purple", strokeWidth: 2 } },
    { id: "e-crop2-final", source: "node-crop-2", target: "node-groq-final", sourceHandle: "Output Image", targetHandle: "Image (Vision)", animated: true, style: { stroke: "purple", strokeWidth: 2 } },
    { id: "e-final-resp", source: "node-groq-final", target: "node-response", sourceHandle: "Response", targetHandle: "result", animated: true, style: { stroke: "purple", strokeWidth: 2 } },
  ];

  return {
    name: "Trial Task Workflow",
    nodes,
    edges,
  };
}

export function isBrokenSampleWorkflow(name: string, nodes: Node[]) {
  const isSampleName = name === "Sample Marketing Workflow" || name === "Trial Task Workflow";
  if (!isSampleName) return false;

  const ids = new Set(nodes.map((node) => node.id));
  const requiredIds = [
    "node-inputs",
    "node-crop-1",
    "node-crop-2",
    "node-groq-1",
    "node-groq-2",
    "node-groq-final",
    "node-response",
  ];

  if (nodes.length !== requiredIds.length) return true;
  return requiredIds.some((id) => !ids.has(id));
}
