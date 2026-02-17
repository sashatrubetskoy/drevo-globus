import { useState, useEffect } from 'react';
import TreeCanvas from './TreeCanvas';
import './FamilyTreePanel.css';

export default function FamilyTreePanel({
  isOpen,
  onToggle,
  selectedPersonId,
  selectPerson,
  graphPeopleMap,
  graphFamilyMap,
  generationColors,
  generations,
  lang,
  isMobile,
}) {
  const [isAnimating, setIsAnimating] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setIsAnimating(true);
      const timer = setTimeout(() => setIsAnimating(false), 300);
      return () => clearTimeout(timer);
    }
  }, [isOpen]);

  const toggleLabel = lang === 'ru' ? 'Древо' : 'Tree';

  if (isMobile) {
    // Mobile: bottom sheet
    return (
      <>
        <button
          className={`tree-toggle-btn tree-toggle-btn-mobile ${isOpen ? 'tree-toggle-btn-active' : ''}`}
          onClick={onToggle}
          title={toggleLabel}
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 3v18" />
            <path d="M5 10l7-7 7 7" />
            <path d="M8 21h8" />
            <circle cx="12" cy="10" r="2" />
          </svg>
        </button>
        <div className={`family-tree-panel family-tree-panel-mobile ${isOpen ? 'family-tree-panel-open' : ''}`}>
          <div className="tree-panel-header">
            <span className="tree-panel-title">{lang === 'ru' ? 'Семейное древо' : 'Family Tree'}</span>
            <button className="tree-panel-close" onClick={onToggle}>&times;</button>
          </div>
          <div className="tree-panel-content">
            <TreeCanvas
              selectedPersonId={selectedPersonId}
              selectPerson={selectPerson}
              graphPeopleMap={graphPeopleMap}
              graphFamilyMap={graphFamilyMap}
              generationColors={generationColors}
              generations={generations}
              lang={lang}
            />
          </div>
        </div>
      </>
    );
  }

  // Desktop: right-side sliding panel
  return (
    <>
      <button
        className={`tree-toggle-btn ${isOpen ? 'tree-toggle-btn-active' : ''}`}
        onClick={onToggle}
      >
        <span className="tree-toggle-text">{toggleLabel}</span>
      </button>
      <div className={`family-tree-panel ${isOpen ? 'family-tree-panel-open' : ''}`}>
        <div className="tree-panel-header">
          <span className="tree-panel-title">{lang === 'ru' ? 'Семейное древо' : 'Family Tree'}</span>
        </div>
        <div className="tree-panel-content">
          <TreeCanvas
            selectedPersonId={selectedPersonId}
            selectPerson={selectPerson}
            graphPeopleMap={graphPeopleMap}
            graphFamilyMap={graphFamilyMap}
            generationColors={generationColors}
            generations={generations}
            lang={lang}
          />
        </div>
      </div>
    </>
  );
}
