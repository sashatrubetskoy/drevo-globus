import { useEffect, useCallback, useMemo } from 'react';
import {
  ReactFlow,
  Controls,
  useReactFlow,
  ReactFlowProvider,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import PersonNode from './PersonNode';
import MarriageNode from './MarriageNode';
import { useTreeLayout } from './useTreeLayout';

function TreeCanvasInner({
  selectedPersonId,
  graphPeopleMap,
  graphFamilyMap,
  generationColors,
  generations,
  selectPerson,
  lang,
}) {
  const { fitView } = useReactFlow();

  const {
    flowNodes,
    flowEdges,
    toggleExpand,
    resetExpanded,
  } = useTreeLayout(selectedPersonId, graphPeopleMap, graphFamilyMap, generationColors, generations);

  // Fit view when selection changes
  useEffect(() => {
    resetExpanded();
    // Small delay to allow nodes to render
    const timer = setTimeout(() => {
      fitView({ padding: 0.2, duration: 300 });
    }, 50);
    return () => clearTimeout(timer);
  }, [selectedPersonId, fitView, resetExpanded]);

  // Fit view when nodes change (expansion)
  useEffect(() => {
    const timer = setTimeout(() => {
      fitView({ padding: 0.2, duration: 300 });
    }, 50);
    return () => clearTimeout(timer);
  }, [flowNodes.length, fitView]);

  const handleExpand = useCallback((nodeId) => {
    // Determine direction based on node level
    const node = flowNodes.find((n) => n.id === nodeId);
    if (node) {
      const direction = node.data.level >= 0 ? 'up' : 'down';
      toggleExpand(nodeId, direction);
    }
  }, [flowNodes, toggleExpand]);

  const nodeTypes = useMemo(() => ({
    person: PersonNode,
    marriage: MarriageNode,
  }), []);

  // Inject callbacks into node data
  const nodesWithCallbacks = useMemo(() => {
    return flowNodes.map((node) => ({
      ...node,
      data: {
        ...node.data,
        onSelect: selectPerson,
        onExpand: handleExpand,
        lang,
      },
    }));
  }, [flowNodes, selectPerson, handleExpand, lang]);

  if (!selectedPersonId || flowNodes.length === 0) {
    return (
      <div className="tree-empty">
        {lang === 'ru' ? 'Выберите человека на карте' : 'Select a person on the map'}
      </div>
    );
  }

  return (
    <ReactFlow
      nodes={nodesWithCallbacks}
      edges={flowEdges}
      nodeTypes={nodeTypes}
      fitView
      minZoom={0.2}
      maxZoom={1.5}
      proOptions={{ hideAttribution: true }}
      nodesDraggable={false}
      nodesConnectable={false}
      elementsSelectable={true}
      panOnScroll={false}
      zoomOnScroll={true}
      onNodeClick={(_, node) => {
        if (node.type === 'person') {
          selectPerson(node.id);
        }
      }}
    >
      <Controls showInteractive={false} />
    </ReactFlow>
  );
}

export default function TreeCanvas(props) {
  return (
    <ReactFlowProvider>
      <TreeCanvasInner {...props} />
    </ReactFlowProvider>
  );
}
