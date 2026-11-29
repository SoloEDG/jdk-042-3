import { useEffect, useRef } from 'react';
import type { DiscState } from '../../../shared/types';
import { BOARD_HEIGHT, BOARD_WIDTH, drawBoard, locateCell, type DrawOptions } from '../lib/render';

interface Props {
  discs: DiscState[];
  editing: boolean;
  onPaint: (cell: number, value: number) => void;
  light?: Float32Array | null;
  windows?: DrawOptions['windows'];
  probeCell?: number | null;
  label: string;
}

export function Board({ discs, editing, onPaint, light, windows, probeCell, label }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const stroke = useRef<{ value: number; last: number } | null>(null);
  useEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    if (ctx) drawBoard(ctx, discs, BOARD_WIDTH, BOARD_HEIGHT, { light, windows, probeCell });
  }, [discs, light, windows, probeCell]);
  function cellAt(event: React.PointerEvent<HTMLCanvasElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    return locateCell((event.clientX - rect.left) / rect.width * BOARD_WIDTH, (event.clientY - rect.top) / rect.height * BOARD_HEIGHT);
  }
  return <canvas ref={canvas} width={BOARD_WIDTH} height={BOARD_HEIGHT} className={editing ? 'board editable' : 'board'} aria-label={label}
    onPointerDown={event => {
      if (!editing) return;
      const cell = cellAt(event);
      if (cell === null) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      stroke.current = { value: 1 - discs[cell].face, last: cell };
      onPaint(cell, stroke.current.value);
    }}
    onPointerMove={event => {
      if (!editing || !stroke.current) return;
      const cell = cellAt(event);
      if (cell !== null && cell !== stroke.current.last) {
        stroke.current.last = cell;
        onPaint(cell, stroke.current.value);
      }
    }}
    onPointerUp={() => { stroke.current = null; }}
    onPointerCancel={() => { stroke.current = null; }}
    onLostPointerCapture={() => { stroke.current = null; }}/>;
}
