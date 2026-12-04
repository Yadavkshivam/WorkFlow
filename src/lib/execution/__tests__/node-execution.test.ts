import { describe, it, expect } from "@jest/globals";
import { executeWorkflow, buildExecutionPlan, fieldsFromRequestNode } from "../engine";
import type { Node, Edge } from "@xyflow/react";

describe("Workflow Node Execution", () => {
  it("should execute requestInputs node correctly", async () => {
    const nodes: Node[] = [
      {
        id: "request",
        type: "requestInputs",
        data: {
          fields: [
            { id: "name", name: "name", value: "John" },
            { id: "description", name: "description", value: "A test user" },
          ],
        },
        position: { x: 0, y: 0 },
      },
      {
        id: "response",
        type: "responseNode",
        data: { variables: [{ key: "name" }, { key: "description" }] },
        position: { x: 200, y: 0 },
      },
    ];

    const edges: Edge[] = [
      {
        id: "edge-1",
        source: "request",
        target: "response",
        sourceHandle: "name",
        targetHandle: "name",
      },
      {
        id: "edge-2",
        source: "request",
        target: "response",
        sourceHandle: "description",
        targetHandle: "description",
      },
    ];

    const result = await executeWorkflow(nodes, edges);
    console.log("RequestInputs result:", JSON.stringify(result.nodeDetails, null, 2));

    expect(result.nodeDetails).toHaveLength(2);
    expect(result.nodeDetails[0].type).toBe("requestInputs");
    expect(result.nodeDetails[0].status).toBe("success");
    expect(result.nodeDetails[1].type).toBe("responseNode");
    expect(result.nodeDetails[1].status).toBe("success");
    expect(result.nodeDetails[1].output).toContain("A test user");
  });

  it("should properly extract fields from requestInputs node", () => {
    const nodeData = {
      fields: [
        { id: "field1", name: "field1", value: "value1" },
        { id: "field2", name: "field2", value: "value2" },
      ],
    };

    const fields = fieldsFromRequestNode(nodeData);
    console.log("Extracted fields:", fields);

    expect(fields.field1).toBe("value1");
    expect(fields.field2).toBe("value2");
  });

  it("should execute responseNode correctly with direct input", async () => {
    const nodes: Node[] = [
      {
        id: "request",
        type: "requestInputs",
        data: {
          fields: [
            { id: "msg", name: "msg", value: "Hello World" },
          ],
        },
        position: { x: 0, y: 0 },
      },
      {
        id: "response",
        type: "responseNode",
        data: { variables: [{ key: "msg" }] },
        position: { x: 200, y: 0 },
      },
    ];

    const edges: Edge[] = [
      {
        id: "edge-1",
        source: "request",
        target: "response",
        sourceHandle: "msg",
        targetHandle: "msg",
      },
    ];

    const result = await executeWorkflow(nodes, edges);
    console.log("ResponseNode result:", JSON.stringify(result.nodeDetails, null, 2));

    expect(result.nodeDetails).toHaveLength(2);
    expect(result.nodeDetails[1].type).toBe("responseNode");
    expect(result.nodeDetails[1].status).toBe("success");
  });

  it("should detect cycles in workflow", () => {
    const nodes: Node[] = [
      { id: "node1", type: "requestInputs", data: {}, position: { x: 0, y: 0 } },
      { id: "node2", type: "responseNode", data: {}, position: { x: 200, y: 0 } },
    ];

    const edges: Edge[] = [
      { id: "edge-1", source: "node1", target: "node2" },
      { id: "edge-2", source: "node2", target: "node1" }, // Creates cycle
    ];

    expect(() => {
      buildExecutionPlan(nodes, edges);
    }).toThrow("Cycle detected in workflow graph");
  });

  it("should build correct execution plan for sequential workflow", () => {
    const nodes: Node[] = [
      { id: "node1", type: "requestInputs", data: {}, position: { x: 0, y: 0 } },
      { id: "node2", type: "responseNode", data: {}, position: { x: 200, y: 0 } },
    ];

    const edges: Edge[] = [
      { id: "edge-1", source: "node1", target: "node2" },
    ];

    const plan = buildExecutionPlan(nodes, edges);
    console.log("Execution plan waves:", plan.waves);

    expect(plan.waves).toHaveLength(2);
    expect(plan.waves[0]).toContain("node1");
    expect(plan.waves[1]).toContain("node2");
  });

  it("should build correct execution plan for parallel workflow", () => {
    const nodes: Node[] = [
      { id: "request", type: "requestInputs", data: {}, position: { x: 0, y: 0 } },
      { id: "node2", type: "responseNode", data: {}, position: { x: 200, y: 0 } },
      { id: "node3", type: "responseNode", data: {}, position: { x: 200, y: 100 } },
    ];

    const edges: Edge[] = [
      { id: "edge-1", source: "request", target: "node2" },
      { id: "edge-2", source: "request", target: "node3" },
    ];

    const plan = buildExecutionPlan(nodes, edges);
    console.log("Parallel execution plan:", plan.waves);

    // Should execute request first, then node2 and node3 in parallel
    expect(plan.waves).toHaveLength(2);
    expect(plan.waves[0]).toContain("request");
    expect(plan.waves[1]).toHaveLength(2);
    expect(plan.waves[1]).toContain("node2");
    expect(plan.waves[1]).toContain("node3");
  });

  it("should provide detailed logs for workflow execution", async () => {
    const nodes: Node[] = [
      {
        id: "request",
        type: "requestInputs",
        data: {
          fields: [{ id: "text", name: "text", value: "Test message" }],
        },
        position: { x: 0, y: 0 },
      },
      {
        id: "response",
        type: "responseNode",
        data: {},
        position: { x: 200, y: 0 },
      },
    ];

    const edges: Edge[] = [
      { id: "edge-1", source: "request", target: "response", sourceHandle: "text", targetHandle: "text" },
    ];

    const result = await executeWorkflow(nodes, edges);
    console.log("Workflow logs:", result.logs);
    console.log("Node details:", JSON.stringify(result.nodeDetails, null, 2));

    expect(result.logs.length).toBeGreaterThan(0);
    expect(result.logs.some(log => log.includes("requestInputs"))).toBe(true);
    expect(result.nodeDetails.every(n => n.status === "success")).toBe(true);
  });
});

