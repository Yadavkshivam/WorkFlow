import { useWorkflowStore } from '../workflowStore';
import { Node } from '@xyflow/react';

describe('useWorkflowStore', () => {
  beforeEach(() => {
    // Reset store to initial state
    useWorkflowStore.setState({
      nodes: [
        {
          id: 'request-inputs',
          type: 'requestInputs',
          position: { x: 100, y: 300 },
          deletable: false,
          data: { fields: [] }
        },
        {
          id: 'response',
          type: 'responseNode',
          position: { x: 800, y: 300 },
          deletable: false,
          data: {}
        }
      ],
      edges: []
    });
  });

  it('should initialize with two default nodes', () => {
    const { nodes } = useWorkflowStore.getState();
    expect(nodes).toHaveLength(2);
    expect(nodes[0].id).toBe('request-inputs');
    expect(nodes[1].id).toBe('response');
  });

  it('should add a new node', () => {
    const newNode: Node = {
      id: 'new-node',
      type: 'custom',
      position: { x: 0, y: 0 },
      data: {}
    };
    
    useWorkflowStore.getState().addNode(newNode);
    
    const { nodes } = useWorkflowStore.getState();
    expect(nodes).toHaveLength(3);
    expect(nodes[2].id).toBe('new-node');
  });

  it('should format edges correctly on connect', () => {
    const connection = {
      source: 'request-inputs',
      target: 'response',
      sourceHandle: null,
      targetHandle: null
    };
    
    useWorkflowStore.getState().onConnect(connection);
    
    const { edges } = useWorkflowStore.getState();
    expect(edges).toHaveLength(1);
    expect(edges[0].source).toBe('request-inputs');
    expect(edges[0].target).toBe('response');
    expect(edges[0].animated).toBe(true);
    expect(edges[0].style).toEqual({ stroke: 'orange', strokeWidth: 2 });
  });

  it('should reject cyclic connections', () => {
    useWorkflowStore.setState({
      nodes: [
        {
          id: 'request-inputs',
          type: 'requestInputs',
          position: { x: 100, y: 300 },
          deletable: false,
          data: { fields: [] }
        },
        {
          id: 'groq-1',
          type: 'groqNode',
          position: { x: 300, y: 300 },
          data: {}
        },
        {
          id: 'response',
          type: 'responseNode',
          position: { x: 800, y: 300 },
          deletable: false,
          data: {}
        }
      ],
      edges: [
        {
          id: 'e1',
          source: 'request-inputs',
          target: 'groq-1',
          sourceHandle: 'text_field',
          targetHandle: 'Prompt'
        },
        {
          id: 'e2',
          source: 'groq-1',
          target: 'response',
          sourceHandle: 'Response',
          targetHandle: 'result'
        }
      ]
    });

    useWorkflowStore.getState().onConnect({
      source: 'response',
      target: 'request-inputs',
      sourceHandle: 'result',
      targetHandle: 'text_field'
    });

    const { edges } = useWorkflowStore.getState();
    expect(edges).toHaveLength(2);
  });

  it('does not count React Flow measuring a node as an undo step', () => {
    const { replaceGraph } = useWorkflowStore.getState();
    replaceGraph(useWorkflowStore.getState().nodes, []);
    const { past, nodes, onNodesChange } = useWorkflowStore.getState();
    onNodesChange([{ id: nodes[0].id, type: 'dimensions', dimensions: { width: 200, height: 100 } }]);
    expect(useWorkflowStore.getState().past).toBe(past);
    onNodesChange([{ id: nodes[0].id, type: 'position', position: { x: 1, y: 2 } }]);
    expect(useWorkflowStore.getState().past).toHaveLength(past.length + 1);
  });
});
