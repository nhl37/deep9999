import { useEffect } from 'react'
import { X } from 'lucide-react'

interface ImageViewerProps {
  src: string
  name: string
  onClose: () => void
}

export default function ImageViewer({ src, name, onClose }: ImageViewerProps): React.JSX.Element {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  return (
    <div className="image-viewer-overlay" onClick={onClose}>
      <div className="image-viewer-body" onClick={(event) => event.stopPropagation()}>
        <div className="image-viewer-head">
          <span className="image-viewer-name">{name}</span>
          <button
            type="button"
            className="image-viewer-close"
            title="关闭（Esc）"
            onClick={onClose}
          >
            <X size={14} />
          </button>
        </div>
        <img className="image-viewer-img" src={src} alt={name} />
      </div>
    </div>
  )
}
