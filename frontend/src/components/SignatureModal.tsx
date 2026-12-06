import React, { useEffect, useRef, useState } from 'react';
import { Check, Eraser, PenTool, Type, Upload, X } from 'lucide-react';

interface SignatureModalProps {
  open: boolean;
  onClose: () => void;
  onConfirm: (dataUrl: string) => void;
}

export const SignatureModal: React.FC<SignatureModalProps> = ({
  open,
  onClose,
  onConfirm,
}) => {
  const [tab, setTab] = useState<'draw' | 'type' | 'upload'>('draw');
  const [inkColor, setInkColor] = useState('#0F172A');
  const [strokeWidth, setStrokeWidth] = useState(3);
  const [typedName, setTypedName] = useState('Elena Vance');
  const [hasInk, setHasInk] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const lastPtRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (!open || tab !== 'draw') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    setHasInk(false);
  }, [open, tab]);

  if (!open) return null;

  const getCoords = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drawingRef.current = true;
    lastPtRef.current = getCoords(e);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current || !canvasRef.current || !lastPtRef.current) return;
    const ctx = canvasRef.current.getContext('2d');
    if (!ctx) return;
    const pt = getCoords(e);
    ctx.strokeStyle = inkColor;
    ctx.lineWidth = strokeWidth * 1.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(lastPtRef.current.x, lastPtRef.current.y);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
    lastPtRef.current = pt;
    if (!hasInk) setHasInk(true);
  };

  const handlePointerUp = () => {
    drawingRef.current = false;
    lastPtRef.current = null;
  };

  const clearCanvas = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx?.clearRect(0, 0, canvas.width, canvas.height);
    setHasInk(false);
  };

  const handleConfirmDraw = () => {
    if (!canvasRef.current || !hasInk) return;
    onConfirm(canvasRef.current.toDataURL('image/png'));
  };

  const handleConfirmTyped = () => {
    if (!typedName.trim()) return;
    const off = document.createElement('canvas');
    off.width = 640;
    off.height = 180;
    const ctx = off.getContext('2d')!;
    ctx.clearRect(0, 0, off.width, off.height);
    ctx.fillStyle = inkColor;
    ctx.font = 'italic 600 62px Georgia, "Times New Roman", serif';
    ctx.textBaseline = 'middle';
    ctx.fillText(typedName.trim(), 28, 96);
    onConfirm(off.toDataURL('image/png'));
  };

  const handleUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        onConfirm(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <div className="workbench-title">
            <PenTool size={16} color="var(--accent-signal)" />
            Signature & Graphic Stamp Studio
          </div>
          <button className="btn btn-icon" onClick={onClose} title="Close">
            <X size={15} />
          </button>
        </div>

        <div style={{ display: 'flex', gap: 6, marginBottom: 14 }}>
          <button
            className={`btn btn-sm ${tab === 'draw' ? 'btn-primary' : ''}`}
            onClick={() => setTab('draw')}
          >
            <PenTool size={13} /> Draw Ink
          </button>
          <button
            className={`btn btn-sm ${tab === 'type' ? 'btn-primary' : ''}`}
            onClick={() => setTab('type')}
          >
            <Type size={13} /> Calligraphic Type
          </button>
          <button
            className={`btn btn-sm ${tab === 'upload' ? 'btn-primary' : ''}`}
            onClick={() => setTab('upload')}
          >
            <Upload size={13} /> Upload PNG/JPG
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 12 }}>
          <span className="field-label" style={{ margin: 0 }}>Ink Pigment:</span>
          {[
            { hex: '#0F172A', label: 'Obsidian' },
            { hex: '#1D4ED8', label: 'Archival Blue' },
            { hex: '#DC2626', label: 'Vermilion Seal' },
          ].map((c) => (
            <button
              key={c.hex}
              className="btn btn-sm"
              style={{
                borderColor: inkColor === c.hex ? 'var(--accent-signal)' : undefined,
                gap: 6,
              }}
              onClick={() => setInkColor(c.hex)}
            >
              <span
                style={{
                  width: 11,
                  height: 11,
                  borderRadius: '50%',
                  background: c.hex,
                  border: '1px solid rgba(255,255,255,0.4)',
                }}
              />
              {c.label}
            </button>
          ))}
        </div>

        {tab === 'draw' && (
          <>
            <div
              style={{
                background: '#F8FAFC',
                borderRadius: 6,
                border: '1px solid var(--border-strong)',
                position: 'relative',
                overflow: 'hidden',
              }}
            >
              <canvas
                ref={canvasRef}
                width={640}
                height={210}
                style={{ width: '100%', height: 175, display: 'block', touchAction: 'none', cursor: 'crosshair' }}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerLeave={handlePointerUp}
              />
              <div
                style={{
                  position: 'absolute',
                  left: 24,
                  right: 24,
                  bottom: 34,
                  borderBottom: '1px dashed #CBD5E1',
                  pointerEvents: 'none',
                }}
              />
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <button className="btn btn-sm" onClick={clearCanvas}>
                  <Eraser size={13} /> Clear Pad
                </button>
                <label className="mono" style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                  Nib: {strokeWidth}px
                </label>
                <input
                  type="range"
                  min={1.5}
                  max={6}
                  step={0.5}
                  value={strokeWidth}
                  onChange={(e) => setStrokeWidth(Number(e.target.value))}
                />
              </div>
              <button className="btn btn-primary" disabled={!hasInk} onClick={handleConfirmDraw}>
                <Check size={14} /> Place Signature on Page
              </button>
            </div>
          </>
        )}

        {tab === 'type' && (
          <div>
            <label className="field-label">Signatory Full Name</label>
            <input
              className="input"
              value={typedName}
              onChange={(e) => setTypedName(e.target.value)}
              placeholder="Type your signature..."
            />
            <div
              style={{
                marginTop: 12,
                background: '#F8FAFC',
                borderRadius: 6,
                padding: '26px 22px',
                color: inkColor,
                fontFamily: 'Georgia, "Times New Roman", serif',
                fontStyle: 'italic',
                fontSize: 36,
                fontWeight: 600,
              }}
            >
              {typedName || 'Signature Preview'}
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 14 }}>
              <button className="btn btn-primary" disabled={!typedName.trim()} onClick={handleConfirmTyped}>
                <Check size={14} /> Place Typed Signature
              </button>
            </div>
          </div>
        )}

        {tab === 'upload' && (
          <div style={{ padding: '18px 0 6px' }}>
            <label className="drop-chamber" style={{ display: 'block', padding: '26px 16px' }}>
              <Upload size={22} color="var(--accent-signal)" style={{ marginBottom: 8 }} />
              <div style={{ fontWeight: 600 }}>Select transparent PNG or JPG signature scan</div>
              <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
                Placed directly as a resizable vector-positioned overlay
              </div>
              <input type="file" accept="image/*" hidden onChange={handleUpload} />
            </label>
          </div>
        )}
      </div>
    </div>
  );
};
