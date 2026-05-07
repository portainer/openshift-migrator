import { useState, useEffect } from 'react';
import styles from './YamlPreview.module.css';

export function YamlPreview({ files, onFilesChange }) {
  const [activeFile, setActiveFile] = useState(0);
  const [localFiles, setLocalFiles] = useState(files || []);
  const [edited, setEdited] = useState({});

  useEffect(() => {
    setLocalFiles(files || []);
  }, [files]);

  if (!localFiles || localFiles.length === 0) return null;

  function handleEdit(content) {
    const updated = localFiles.map((f, i) =>
      i === activeFile ? { ...f, content } : f
    );
    setLocalFiles(updated);
    setEdited(e => ({ ...e, [activeFile]: true }));
    onFilesChange?.(updated);
  }

  return (
    <div className={styles.container}>
      <div className={styles.tabs}>
        {localFiles.map((f, i) => (
          <button
            key={f.name}
            className={`${styles.tab} ${i === activeFile ? styles.active : ''}`}
            onClick={() => setActiveFile(i)}
          >
            {f.name}{edited[i] ? ' *' : ''}
          </button>
        ))}
        <span className={styles.editHint}>Editable — changes will be committed to git</span>
      </div>
      <textarea
        className={styles.editor}
        value={localFiles[activeFile]?.content || ''}
        onChange={e => handleEdit(e.target.value)}
        spellCheck={false}
      />
    </div>
  );
}
