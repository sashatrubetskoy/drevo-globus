import { useState, useMemo, useCallback } from 'react';

const NODE_WIDTH = 80;
const NODE_HEIGHT = 40;
const HORIZONTAL_GAP = 16;
const VERTICAL_GAP = 50;

/**
 * Build a visible tree starting from selectedPersonId
 * Collects 2 generations up (ancestors) and 2 generations down (descendants)
 */
function buildVisibleTree(selectedPersonId, graphPeopleMap, graphFamilyMap, expandedNodes) {
  if (!selectedPersonId) return { nodes: [], edges: [], expandable: new Set(), marriageNodes: [] };

  const nodes = new Map(); // id -> { id, person, level }
  const edges = [];
  const expandable = new Set();
  const marriageNodes = new Map(); // familyId -> { id, level, spouses: [id1, id2] }
  const childToFamily = new Map(); // childId -> familyId (for connecting children to marriage nodes)

  const ancestorLevels = expandedNodes.has(selectedPersonId + ':up') ? 4 : 2;
  const descendantLevels = expandedNodes.has(selectedPersonId + ':down') ? 4 : 2;

  // BFS upward through parentFamilyId (ancestors)
  const upQueue = [{ id: selectedPersonId, level: 0 }];
  const visited = new Set();

  while (upQueue.length > 0) {
    const { id, level } = upQueue.shift();
    if (visited.has(id)) continue;
    visited.add(id);

    const person = graphPeopleMap.get(id);
    if (!person) continue;

    if (!nodes.has(id)) {
      nodes.set(id, { id, person, level });
    }

    // Check for expansion of ancestors
    const expandKey = id + ':up';
    const maxUp = expandedNodes.has(expandKey) ? 4 : ancestorLevels;

    if (level < maxUp && person.parentFamilyId) {
      const family = graphFamilyMap.get(person.parentFamilyId);
      if (family) {
        const parents = [family.husband, family.wife].filter(Boolean);
        for (const parentId of parents) {
          if (!visited.has(parentId)) {
            upQueue.push({ id: parentId, level: level + 1 });
          }
        }
        // Create marriage node for parents
        if (parents.length === 2) {
          const marriageId = `marriage:${person.parentFamilyId}`;
          if (!marriageNodes.has(person.parentFamilyId)) {
            marriageNodes.set(person.parentFamilyId, {
              id: marriageId,
              level: level + 1,
              spouses: parents,
            });
          }
          // Child connects to marriage node
          childToFamily.set(id, person.parentFamilyId);

          // Add full siblings (other children of same parents) at same level
          if (family.children) {
            for (const siblingId of family.children) {
              if (siblingId !== id && !nodes.has(siblingId)) {
                const siblingPerson = graphPeopleMap.get(siblingId);
                if (siblingPerson) {
                  nodes.set(siblingId, { id: siblingId, person: siblingPerson, level, isSibling: true });
                  childToFamily.set(siblingId, person.parentFamilyId);
                }
              }
            }
          }
        } else if (parents.length === 1) {
          // Single parent - connect directly
          edges.push({
            id: `${parents[0]}->${id}`,
            source: parents[0],
            target: id,
            type: 'parent-child',
          });

          // Add siblings for single parent too
          if (family.children) {
            for (const siblingId of family.children) {
              if (siblingId !== id && !nodes.has(siblingId)) {
                const siblingPerson = graphPeopleMap.get(siblingId);
                if (siblingPerson) {
                  nodes.set(siblingId, { id: siblingId, person: siblingPerson, level, isSibling: true });
                  edges.push({
                    id: `${parents[0]}->${siblingId}`,
                    source: parents[0],
                    target: siblingId,
                    type: 'parent-child',
                  });
                }
              }
            }
          }
        }
      }
    } else if (level >= maxUp && person.parentFamilyId) {
      expandable.add(id);
    }
  }

  // BFS downward through spouseFamilyIds->children (descendants)
  const downQueue = [{ id: selectedPersonId, level: 0 }];
  const downVisited = new Set();

  while (downQueue.length > 0) {
    const { id, level } = downQueue.shift();
    if (downVisited.has(id)) continue;
    downVisited.add(id);

    const person = graphPeopleMap.get(id);
    if (!person) continue;

    if (!nodes.has(id)) {
      nodes.set(id, { id, person, level });
    } else if (level < 0) {
      // Update level for descendants (negative levels)
      const existing = nodes.get(id);
      if (existing.level > level) {
        existing.level = level;
      }
    }

    const expandKey = id + ':down';
    const maxDown = expandedNodes.has(expandKey) ? 4 : descendantLevels;

    if (Math.abs(level) < maxDown && person.spouseFamilyIds) {
      for (const famId of person.spouseFamilyIds) {
        const family = graphFamilyMap.get(famId);
        if (!family) continue;

        // Add spouse
        const spouseId = family.husband === id ? family.wife : family.husband;
        if (spouseId) {
          // Add spouse node if not already present
          if (!nodes.has(spouseId)) {
            const spousePerson = graphPeopleMap.get(spouseId);
            if (spousePerson) {
              nodes.set(spouseId, { id: spouseId, person: spousePerson, level, isSpouse: true });
            }
          }
          // Create marriage node
          const marriageId = `marriage:${famId}`;
          if (!marriageNodes.has(famId)) {
            marriageNodes.set(famId, {
              id: marriageId,
              level: level,
              spouses: [id, spouseId],
            });
          }
        }

        // Add children
        if (family.children) {
          for (const childId of family.children) {
            if (!downVisited.has(childId)) {
              downQueue.push({ id: childId, level: level - 1 });
              // Connect child to marriage node if both parents exist
              if (spouseId && nodes.has(spouseId)) {
                childToFamily.set(childId, famId);
              } else {
                // Single parent - connect directly
                edges.push({
                  id: `${id}->${childId}`,
                  source: id,
                  target: childId,
                  type: 'parent-child',
                });
              }
            }
          }
        }
      }
    } else if (Math.abs(level) >= maxDown && person.spouseFamilyIds?.length > 0) {
      // Check if has children
      const hasChildren = person.spouseFamilyIds.some((famId) => {
        const family = graphFamilyMap.get(famId);
        return family && family.children && family.children.length > 0;
      });
      if (hasChildren) {
        expandable.add(id);
      }
    }
  }

  // Create edges for marriage nodes
  for (const [famId, marriage] of marriageNodes) {
    const [spouse1, spouse2] = marriage.spouses;
    // Edges from spouses to marriage node
    // spouse1 is on left, connects with right handle
    // spouse2 is on right, connects with left handle
    edges.push({
      id: `${spouse1}->marriage:${famId}`,
      source: spouse1,
      target: marriage.id,
      type: 'spouse-to-marriage',
      sourceHandle: 'right',
    });
    edges.push({
      id: `${spouse2}->marriage:${famId}`,
      source: spouse2,
      target: marriage.id,
      type: 'spouse-to-marriage',
      sourceHandle: 'left',
    });
  }

  // Create edges from marriage nodes to children
  for (const [childId, famId] of childToFamily) {
    const marriage = marriageNodes.get(famId);
    if (marriage) {
      edges.push({
        id: `marriage:${famId}->${childId}`,
        source: marriage.id,
        target: childId,
        type: 'parent-child',
      });
    }
  }

  return {
    nodes: Array.from(nodes.values()),
    edges,
    expandable,
    marriageNodes: Array.from(marriageNodes.values()),
  };
}

/**
 * Layout nodes hierarchically (horizontal)
 * Ancestors on left, selected in middle, descendants on right
 */
function layoutNodes(treeNodes, marriageNodes, selectedPersonId) {
  if (treeNodes.length === 0) return { personNodes: [], marriageNodePositions: [] };

  // Group by level
  const byLevel = new Map();
  for (const node of treeNodes) {
    const level = node.level;
    if (!byLevel.has(level)) byLevel.set(level, []);
    byLevel.get(level).push(node);
  }

  const levels = Array.from(byLevel.keys()).sort((a, b) => b - a); // Highest (ancestors) first

  // Find the selected person's level to center horizontally
  const selectedNode = treeNodes.find((n) => n.id === selectedPersonId);
  const centerLevel = selectedNode ? selectedNode.level : 0;

  const positioned = [];
  const nodePositions = new Map(); // id -> { x, y }

  for (const level of levels) {
    const nodesAtLevel = byLevel.get(level);

    // Sort nodes to keep spouses adjacent
    nodesAtLevel.sort((a, b) => {
      // Try to keep spouses together by checking marriage nodes
      for (const m of marriageNodes) {
        if (m.spouses.includes(a.id) && m.spouses.includes(b.id)) {
          return m.spouses.indexOf(a.id) - m.spouses.indexOf(b.id);
        }
      }
      return 0;
    });

    const count = nodesAtLevel.length;
    const totalHeight = count * NODE_HEIGHT + (count - 1) * HORIZONTAL_GAP;
    const startY = -totalHeight / 2;

    // X position: ancestors on left (smaller x), descendants on right (larger x)
    const x = (centerLevel - level) * (NODE_WIDTH + VERTICAL_GAP);

    nodesAtLevel.forEach((node, i) => {
      const y = startY + i * (NODE_HEIGHT + HORIZONTAL_GAP);
      positioned.push({ ...node, x, y });
      nodePositions.set(node.id, { x: x + NODE_WIDTH / 2, y: y + NODE_HEIGHT / 2 });
    });
  }

  // Position marriage nodes at midpoint between spouses
  const marriageNodePositions = [];
  for (const marriage of marriageNodes) {
    const pos1 = nodePositions.get(marriage.spouses[0]);
    const pos2 = nodePositions.get(marriage.spouses[1]);
    if (pos1 && pos2) {
      marriageNodePositions.push({
        id: marriage.id,
        x: pos1.x - 5, // Same level as spouses
        y: (pos1.y + pos2.y) / 2 - 5, // Center between spouses vertically
      });
    }
  }

  return { personNodes: positioned, marriageNodePositions };
}

export function useTreeLayout(selectedPersonId, graphPeopleMap, graphFamilyMap, generationColors, generations) {
  const [expandedNodes, setExpandedNodes] = useState(new Set());

  // Reset expanded nodes when selection changes
  const resetExpanded = useCallback(() => {
    setExpandedNodes(new Set());
  }, []);

  const toggleExpand = useCallback((nodeId, direction) => {
    setExpandedNodes((prev) => {
      const next = new Set(prev);
      const key = nodeId + ':' + direction;
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  }, []);

  const { nodes, edges, expandable, marriageNodes } = useMemo(() => {
    return buildVisibleTree(selectedPersonId, graphPeopleMap, graphFamilyMap, expandedNodes);
  }, [selectedPersonId, graphPeopleMap, graphFamilyMap, expandedNodes]);

  const { personNodes, marriageNodePositions } = useMemo(() => {
    return layoutNodes(nodes, marriageNodes, selectedPersonId);
  }, [nodes, marriageNodes, selectedPersonId]);

  // Convert to ReactFlow format
  const flowNodes = useMemo(() => {
    const personFlowNodes = personNodes.map((node) => {
      const gen = generations.get(node.id);
      const color = generationColors[gen] || '#888';
      return {
        id: node.id,
        type: 'person',
        position: { x: node.x, y: node.y },
        data: {
          person: node.person,
          color,
          isSelected: node.id === selectedPersonId,
          isExpandable: expandable.has(node.id),
          isSpouse: node.isSpouse,
          level: node.level,
        },
      };
    });

    // Add invisible marriage nodes
    const marriageFlowNodes = marriageNodePositions.map((node) => ({
      id: node.id,
      type: 'marriage',
      position: { x: node.x, y: node.y },
      data: {},
    }));

    return [...personFlowNodes, ...marriageFlowNodes];
  }, [personNodes, marriageNodePositions, selectedPersonId, expandable, generationColors, generations]);

  const flowEdges = useMemo(() => {
    return edges.map((edge) => {
      if (edge.type === 'spouse-to-marriage') {
        // Spouse edges: top/bottom handles for vertical spouse arrangement
        return {
          id: edge.id,
          source: edge.source,
          target: edge.target,
          sourceHandle: edge.sourceHandle === 'right' ? 'top' : 'bottom',
          targetHandle: 'spouse-in',
          type: 'straight',
          style: { stroke: '#f48fb1', strokeWidth: 2, strokeDasharray: '5,5' },
          animated: false,
        };
      }
      if (edge.source.startsWith('marriage:')) {
        // From marriage node to child (horizontal: right to left)
        return {
          id: edge.id,
          source: edge.source,
          target: edge.target,
          sourceHandle: 'right',
          targetHandle: 'left',
          type: 'smoothstep',
          style: { stroke: 'rgba(255, 255, 255, 0.5)', strokeWidth: 2 },
          animated: false,
        };
      }
      // Parent-child edges (horizontal: right to left)
      return {
        id: edge.id,
        source: edge.source,
        target: edge.target,
        sourceHandle: 'right',
        targetHandle: 'left',
        type: 'smoothstep',
        style: { stroke: 'rgba(255, 255, 255, 0.5)', strokeWidth: 2 },
        animated: false,
      };
    });
  }, [edges]);

  return {
    flowNodes,
    flowEdges,
    expandedNodes,
    toggleExpand,
    resetExpanded,
  };
}
