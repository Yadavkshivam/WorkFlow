import type { Edge, Node } from "@xyflow/react";
import { dataFields, dataNumber, nodeData } from "@/lib/execution/node-data";

function normalizeNodeType(type?: string) {
  const aliases: Record<string, string> = {
    "request-inputs": "requestInputs",
    requestInputs: "requestInputs",
    gemini: "groqNode",
    geminiNode: "groqNode",
    groq: "groqNode",
    groqNode: "groqNode",
    "crop-image": "cropImageNode",
    cropImageNode: "cropImageNode",
    response: "responseNode",
    responseNode: "responseNode",
  };

  return aliases[type ?? ""] ?? type ?? "unknown";
}

function normalizeFieldType(type?: string) {
  if (type === "text") return "text_field";
  if (type === "image") return "image_field";
  return type ?? "text_field";
}

function normalizeNodeData(node: Node) {
  const type = normalizeNodeType(node.type);
  const data = (node.data ?? {}) as Record<string, unknown>;

  if (type === "requestInputs") {
    const rawFields = Array.isArray(data.fields) ? dataFields(data) : dataFields(data, "variables");

    return {
      ...data,
      // Keep field settings (label, required, options, ...) used by published apps.
      fields: rawFields.map((field) => ({
        ...field,
        id: field.id ?? field.name,
        name: field.name ?? field.id,
        type: normalizeFieldType(typeof field.type === "string" ? field.type : undefined),
        value: field.value ?? "",
      })),
    };
  }

  if (type === "cropImageNode") {
    return {
      ...data,
      x: dataNumber(data, "x", 0),
      y: dataNumber(data, "y", 0),
      width: dataNumber(data, "width", 100),
      height: dataNumber(data, "height", 100),
    };
  }

  return data;
}

function normalizeHandle(handle?: string | null) {
  if (!handle) return handle;

  const aliases: Record<string, string> = {
    prompt: "Prompt",
    output: "Response",
    image: "Input Image",
    result: "result",
    "Image (Vision)": "Image (Vision)",
    "System Prompt": "System Prompt",
  };

  return aliases[handle] ?? handle;
}

export function normalizeWorkflowGraph(nodes: Node[], edges: Edge[]) {
  const normalizedNodes = nodes.map((node) => {
    const type = normalizeNodeType(node.type);
    return {
      ...node,
      type,
      data: normalizeNodeData(node),
    };
  });

  const nodeMap = new Map(normalizedNodes.map((node) => [node.id, node]));

  const normalizedEdges = edges.map((edge) => {
    const targetNode = nodeMap.get(edge.target);
    const sourceNode = nodeMap.get(edge.source);
    const sourceType = normalizeNodeType(sourceNode?.type);
    const targetType = normalizeNodeType(targetNode?.type);

    let sourceHandle = normalizeHandle(edge.sourceHandle);
    let targetHandle = normalizeHandle(edge.targetHandle);

    // A step's own output field may be called "image" or "prompt": keep its name.
    const outputs = Array.isArray(nodeData(sourceNode).calculations) ? (nodeData(sourceNode).calculations as { name?: unknown }[]) : dataFields(sourceNode?.data);
    if (["aiStructuredNode", "extractNode", "calculateNode"].includes(sourceType) && outputs.some((field) => field?.name === edge.sourceHandle)) {
      sourceHandle = edge.sourceHandle;
    }

    if (sourceType === "requestInputs") {
      const matchedField = dataFields(sourceNode?.data).find((field) => field.id === edge.sourceHandle || field.name === edge.sourceHandle);
      if (matchedField?.name) {
        sourceHandle = String(matchedField.name);
      }
    }

    if (targetType === "responseNode") {
      targetHandle = "result";
    }

    if (targetType === "cropImageNode") {
      targetHandle = "Input Image";
    }

    if (targetType === "groqNode" && sourceType === "cropImageNode") {
      targetHandle = "Image (Vision)";
      sourceHandle = "Output Image";
    }

    if (sourceType === "cropImageNode") {
      sourceHandle = "Output Image";
    }

    if (sourceType === "groqNode") {
      sourceHandle = "Response";
    }

    if (targetType === "groqNode" && targetHandle === "Prompt") {
      targetHandle = "Prompt";
    }

    return {
      ...edge,
      sourceHandle,
      targetHandle,
      animated: true,
      style: { ...(edge.style ?? {}), stroke: "purple", strokeWidth: 2 },
    };
  });

  const changed =
    JSON.stringify(nodes) !== JSON.stringify(normalizedNodes) ||
    JSON.stringify(edges) !== JSON.stringify(normalizedEdges);

  return {
    nodes: normalizedNodes,
    edges: normalizedEdges,
    changed,
  };
}

function sanitizeNodeData(node: Node) {
  const type = normalizeNodeType(node.type);
  const data = nodeData(node);

  if (type === "requestInputs") {
    return {
      ...data,
      fields: dataFields(data).map((field, index) => ({
        ...field,
        id: String(field.id ?? `field_${index + 1}`),
        name: String(field.name ?? field.id ?? `field_${index + 1}`),
        type: normalizeFieldType(typeof field.type === "string" ? field.type : undefined),
        value: field.value ?? "",
      })),
    };
  }

  if (type === "cropImageNode") {
    return {
      ...data,
      x: Number(data.x ?? 0),
      y: Number(data.y ?? 0),
      width: Number(data.width ?? 100),
      height: Number(data.height ?? 100),
    };
  }

  if (type === "responseNode") {
    return {
      ...data,
      variables: Array.isArray(data.variables)
        ? dataFields(data, "variables").map((item, index) => ({
            ...item,
            id: String(item.id ?? `response_${index + 1}`),
            name: String(item.name ?? item.id ?? `response_${index + 1}`),
            type: String(item.type ?? "text"),
          }))
        : [],
    };
  }

  return data;
}

export function sanitizeWorkflowGraph(nodes: Node[], edges: Edge[]) {
  const normalized = normalizeWorkflowGraph(nodes, edges);

  const sanitizedNodes: Node[] = normalized.nodes.map((node) => ({
    ...node,
    id: String(node.id),
    type: normalizeNodeType(node.type),
    position: {
      x: Number(node.position?.x) || 0,
      y: Number(node.position?.y) || 0,
    },
    data: sanitizeNodeData(node),
  }));

  const nodeIds = new Set(sanitizedNodes.map((node) => node.id));

  const sanitizedEdges: Edge[] = normalized.edges
    .filter((edge) => nodeIds.has(edge.source) && nodeIds.has(edge.target))
    .map((edge, index) => ({
      ...edge,
      id: String(edge.id ?? `edge_${index + 1}`),
      source: String(edge.source),
      target: String(edge.target),
      sourceHandle: edge.sourceHandle ?? null,
      targetHandle: edge.targetHandle ?? null,
      animated: true,
      style: { ...(edge.style ?? {}), stroke: "purple", strokeWidth: 2 },
    }));

  return {
    nodes: sanitizedNodes,
    edges: sanitizedEdges,
  };
}

export function buildWorkflowTransferPayload(name: string, nodes: Node[], edges: Edge[]) {
  const sanitized = sanitizeWorkflowGraph(nodes, edges);
  return {
    version: 1,
    name,
    nodes: sanitized.nodes,
    edges: sanitized.edges,
  };
}
