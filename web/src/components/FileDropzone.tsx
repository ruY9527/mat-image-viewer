import { useRef, useState, type ReactNode } from 'react';
import { FileUp } from 'lucide-react';
import { filesFromDrop } from '../utils/fileSelection';

interface FileDropzoneProps {
  children: ReactNode;
  onFiles: (files: File[]) => void;
  onError: (message: string) => void;
}

export function FileDropzone({ children, onFiles, onError }: FileDropzoneProps) {
  const depth = useRef(0);
  const [active, setActive] = useState(false);
  return (
    <div
      className="drop-root"
      onDragEnter={(event) => { event.preventDefault(); depth.current += 1; setActive(true); }}
      onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; }}
      onDragLeave={(event) => {
        event.preventDefault();
        depth.current = Math.max(0, depth.current - 1);
        if (depth.current === 0) setActive(false);
      }}
      onDrop={async (event) => {
        event.preventDefault();
        depth.current = 0;
        setActive(false);
        try {
          const files = await filesFromDrop(event.dataTransfer);
          if (files.length > 0) onFiles(files);
        } catch (error) {
          onError(`拖拽读取失败：${error instanceof Error ? error.message : String(error)}`);
        }
      }}
    >
      {children}
      {active && <div className="drop-overlay"><FileUp size={30} /><strong>释放以在本地打开科研数据</strong><span>MAT / NPY / NPZ / HDF5 / TIFF / ENVI · 支持多文件与文件夹</span></div>}
    </div>
  );
}
