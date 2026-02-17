import { memo } from 'react';
import { Handle, Position } from '@xyflow/react';

function PersonNode({ data, id }) {
  const { person, color, isSelected, isExpandable, isSpouse, onSelect, onExpand, lang } = data;

  const fullName = lang === 'ru' && person.nameRu ? person.nameRu : person.name;

  // Put each name part on its own line
  const displayName = fullName.trim().split(/\s+/).join('\n');

  return (
    <div
      className={`tree-person-node ${isSelected ? 'tree-person-node-selected' : ''} ${isSpouse ? 'tree-person-node-spouse' : ''}`}
      style={{ borderColor: color }}
      onClick={(e) => {
        e.stopPropagation();
        onSelect(id);
      }}
    >
      <Handle type="target" position={Position.Top} id="top" style={{ opacity: 0 }} />
      <Handle type="source" position={Position.Bottom} id="bottom" style={{ opacity: 0 }} />
      <Handle type="source" position={Position.Right} id="right" style={{ opacity: 0 }} />
      <Handle type="source" position={Position.Left} id="left" style={{ opacity: 0 }} />
      <div className="tree-person-name" style={{ whiteSpace: 'pre-line' }}>{displayName}</div>
      {isExpandable && (
        <button
          className="tree-expand-btn"
          onClick={(e) => {
            e.stopPropagation();
            onExpand(id);
          }}
          title={lang === 'ru' ? 'Показать больше' : 'Show more'}
        >
          +
        </button>
      )}
    </div>
  );
}

export default memo(PersonNode);
