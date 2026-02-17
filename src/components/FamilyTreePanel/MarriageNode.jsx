import { memo } from 'react';
import { Handle, Position } from '@xyflow/react';

function MarriageNode() {
  return (
    <div className="tree-marriage-node">
      <Handle
        type="target"
        position={Position.Left}
        id="spouse-in"
        style={{ opacity: 0, top: '50%', left: '50%', transform: 'translate(-50%, -50%)' }}
      />
      <Handle
        type="source"
        position={Position.Right}
        id="right"
        style={{ opacity: 0 }}
      />
    </div>
  );
}

export default memo(MarriageNode);
